package io.github.seguierjonathan.astropointer.phone

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.hypot

/**
 * Orientation absolue du téléphone (gyroscope + accéléromètre + boussole fusionnés par Android).
 * Le quaternion est envoyé brut à l'ESP32 : c'est l'interface de pilotage qui en déduit
 * la direction visée selon l'axe choisi (caméra arrière ou bord supérieur).
 */
class SensorSource(context: Context) : SensorEventListener {
    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val rotation: Sensor? = sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    private val magnetic: Sensor? = sm.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)

    val available get() = rotation != null

    /** Quaternion [x, y, z, w] : repère téléphone → repère monde (x est, y nord, z zénith). */
    @Volatile var quaternion: FloatArray? = null
        private set

    /** Précision de la boussole : 0 non fiable … 3 haute, -1 inconnue. */
    @Volatile var accuracy = -1
        private set

    @Volatile private var lastUpdate = 0L

    val fresh get() = quaternion != null && SystemClock.elapsedRealtime() - lastUpdate < 1000

    fun start() {
        rotation?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
        magnetic?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_UI) }
    }

    fun stop() = sm.unregisterListener(this)

    override fun onSensorChanged(event: SensorEvent) {
        when (event.sensor.type) {
            Sensor.TYPE_ROTATION_VECTOR -> {
                val q = FloatArray(4)
                SensorManager.getQuaternionFromVector(q, event.values) // [w, x, y, z]
                quaternion = floatArrayOf(q[1], q[2], q[3], q[0])
                lastUpdate = SystemClock.elapsedRealtime()
            }
            Sensor.TYPE_MAGNETIC_FIELD -> accuracy = event.accuracy
        }
    }

    override fun onAccuracyChanged(sensor: Sensor, value: Int) {
        if (sensor.type == Sensor.TYPE_MAGNETIC_FIELD) accuracy = value
    }

    /** Direction de la caméra arrière (azimut, hauteur) en degrés, pour l'affichage local. */
    fun backCameraPointing(): Pair<Double, Double>? {
        val q = quaternion ?: return null
        val (x, y, z, w) = q.map { it.toDouble() }
        val vx = -2 * (x * z + y * w)
        val vy = -2 * (y * z - x * w)
        val vz = -(1 - 2 * (x * x + y * y))
        val az = (Math.toDegrees(atan2(vx, vy)) + 360) % 360
        val alt = Math.toDegrees(asin((vz / hypot(hypot(vx, vy), vz)).coerceIn(-1.0, 1.0)))
        return az to alt
    }
}
