package io.github.seguierjonathan.astropointer.phone

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.location.Location
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Téléphone capteur : une fois fixé sur la monture, il envoie en continu son orientation
 * et sa position GPS à l'ESP32. Tout le pilotage se fait depuis un autre appareil.
 */
class MainActivity : Activity(), HubClient.Events {

    private lateinit var sensors: SensorSource
    private lateinit var gps: GpsSource
    private lateinit var hub: HubClient
    private lateinit var camera: CameraSource
    private lateinit var photoServer: PhotoServer
    private val main = Handler(Looper.getMainLooper())
    private var controllers = 0

    // Vues mises à jour
    private lateinit var espDot: View
    private lateinit var espText: TextView
    private lateinit var espDetail: TextView
    private lateinit var aimText: TextView
    private lateinit var compassText: TextView
    private lateinit var gpsText: TextView
    private lateinit var photoText: TextView
    private lateinit var photoDetail: TextView
    private lateinit var hostInput: EditText
    private lateinit var blackout: View

    // ───── Couleurs (mêmes que l'interface de pilotage) ─────
    private val bg = Color.parseColor("#05070D")
    private val surface = Color.parseColor("#0F1522")
    private val line = Color.parseColor("#1D2638")
    private val fg = Color.parseColor("#E8EDF7")
    private val muted = Color.parseColor("#7F8BA3")
    private val accent = Color.parseColor("#F5B84B")
    private val ok = Color.parseColor("#46D39A")
    private val bad = Color.parseColor("#FF5D6C")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        sensors = SensorSource(this)
        gps = GpsSource(this) { sendGps(it) }
        hub = HubClient(this, this)
        hub.manualHost = getSharedPreferences("astropointer", MODE_PRIVATE).getString("host", "") ?: ""

        val photoDir = java.io.File(getExternalFilesDir(android.os.Environment.DIRECTORY_PICTURES) ?: filesDir, "AstroPointer")
            .apply { mkdirs() }
        camera = CameraSource(this, photoDir) { msg -> main.post { hub.send(msg); refresh() } }
        camera.permission = granted(Manifest.permission.CAMERA)
        photoServer = PhotoServer(photoDir).also { it.start() }

        setContentView(buildUi())

        sensors.start()
        hub.start()
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) gps.start()
        val missing = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.CAMERA)
            .filterNot { granted(it) }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)

        main.post(sendLoop)
        main.post(uiLoop)
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        sensors.stop()
        gps.stop()
        hub.stop()
        camera.release()
        photoServer.stop()
        super.onDestroy()
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)) gps.start()
        camera.permission = granted(Manifest.permission.CAMERA)
        sendCamera()
    }

    private fun sendCamera() { hub.send(camera.capsJson(PhotoServer.localIp(), photoServer.port)) }

    @Deprecated("Bouton retour : on quitte d'abord l'écran noir")
    override fun onBackPressed() {
        @Suppress("DEPRECATION")
        if (blackout.visibility == View.VISIBLE) setBlackout(false) else super.onBackPressed()
    }

    // ───── Envoi des données à l'ESP32 ─────

    /** Orientation 10 fois par seconde. */
    private val sendLoop = object : Runnable {
        override fun run() {
            val q = sensors.quaternion
            if (q != null && sensors.fresh) {
                val arr = JSONArray()
                q.forEach { arr.put(String.format(Locale.US, "%.5f", it).toDouble()) }
                hub.send(JSONObject().put("type", "orient").put("q", arr).put("acc", sensors.accuracy))
            }
            main.postDelayed(this, 100)
        }
    }

    private fun sendGps(loc: Location) {
        hub.send(JSONObject()
            .put("type", "gps")
            .put("lat", loc.latitude)
            .put("lon", loc.longitude)
            .put("alt", loc.altitude)
            .put("acc", loc.accuracy.toDouble()))
    }

    override fun onConnection(state: HubClient.State, host: String?) {
        if (state == HubClient.State.CONNECTED) {
            gps.last?.let { sendGps(it) } // le GPS connu tout de suite
            sendCamera()
        } else controllers = 0
        refresh()
    }

    override fun onMessage(msg: JSONObject) {
        if (msg.optString("type") == "status") controllers = msg.optInt("controllers", 0)
        if (msg.optString("to") != "phone") return
        when (msg.optString("cmd")) {
            "camera" -> sendCamera()
            "capture" -> camera.start(CameraSource.Params(
                expMs = msg.optDouble("exp", 1000.0),
                iso = msg.optInt("iso", 800),
                count = msg.optInt("count", 1),
                intervalS = msg.optDouble("interval", 1.0),
                dark = msg.optString("frame") == "dark",
                label = CameraSource.cleanLabel(msg.optString("label")),
                raw = msg.optBoolean("raw", false),
            ))
            "captureStop" -> camera.stop()
            "deletePhotos" -> {
                val arr = msg.optJSONArray("names") ?: JSONArray()
                val n = camera.delete((0 until arr.length()).map { arr.optString(it) })
                hub.send(JSONObject().put("type", "deleted").put("count", n))
            }
        }
        refresh()
    }

    // ───── Affichage ─────

    private val uiLoop = object : Runnable {
        override fun run() {
            refresh()
            main.postDelayed(this, 250)
        }
    }

    private fun refresh() {
        when (hub.state) {
            HubClient.State.CONNECTED -> {
                setDot(espDot, ok)
                espText.text = "Connecté à l'ESP32"
                espDetail.text = "${hub.host} · ${if (controllers == 0) "aucun appareil de pilotage" else "$controllers appareil(s) de pilotage"}"
            }
            HubClient.State.CONNECTING -> {
                setDot(espDot, accent)
                espText.text = "Connexion…"
                espDetail.text = "Essai : ${hub.host}"
            }
            HubClient.State.SEARCHING -> {
                setDot(espDot, bad)
                espText.text = "Recherche de l'ESP32…"
                espDetail.text = "Le téléphone doit être sur le Wi-Fi « AstroPointer » ou sur le même réseau que l'ESP32."
            }
        }

        if (!sensors.available) {
            aimText.text = "Pas de capteur d'orientation"
            compassText.text = "Ce téléphone ne peut pas servir de capteur."
        } else {
            val p = sensors.backCameraPointing()
            aimText.text = if (p == null) "—" else String.format(Locale.FRANCE, "az %.1f°   haut %.1f°", p.first, p.second)
            compassText.text = when (sensors.accuracy) {
                3 -> "Boussole : précision haute"
                2 -> "Boussole : précision moyenne"
                1, 0 -> "Boussole à calibrer : décris des « 8 » avec le téléphone"
                else -> "Boussole : précision inconnue"
            }
            compassText.setTextColor(if (sensors.accuracy in 0..1) bad else muted)
        }

        val loc = gps.last
        gpsText.text = if (loc == null) "En attente de la position…"
        else String.format(Locale.FRANCE, "%.5f, %.5f   ±%.0f m", loc.latitude, loc.longitude, loc.accuracy)

        photoText.text = when {
            !camera.permission -> "Caméra non autorisée"
            camera.busy -> camera.progress
            camera.progress.isNotEmpty() -> camera.progress
            else -> "Prêt"
        }
        photoText.setTextColor(if (camera.busy) accent else fg)
        if (now - lastPhotoInfo > 3000) {   // compter les fichiers : pas à chaque rafraîchissement
            lastPhotoInfo = now
            val ip = PhotoServer.localIp()
            photoDetail.text = String.format(Locale.FRANCE, "%d photo(s) sur le téléphone · pose %s à %s · ISO %d–%d%s\nPhotos servies sur http://%s:%d",
                camera.photoCount(), fmtExp(camera.expMinMs), fmtExp(camera.expMaxMs), camera.isoMin, camera.isoMax,
                if (camera.manual) "" else " (pose manuelle non gérée : automatique)",
                ip ?: "?", photoServer.port)
        }
    }

    private var lastPhotoInfo = 0L
    private val now get() = android.os.SystemClock.uptimeMillis()
    private fun fmtExp(ms: Double) = if (ms >= 1000) String.format(Locale.FRANCE, "%.1f s", ms / 1000) else String.format(Locale.FRANCE, "1/%.0f s", 1000 / ms)

    private fun setBlackout(on: Boolean) {
        blackout.visibility = if (on) View.VISIBLE else View.GONE
        window.attributes = window.attributes.apply {
            screenBrightness = if (on) 0.01f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
    }

    // ───── Construction de l'interface ─────

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun buildUi(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(28), dp(20), dp(28))
        }

        column.addView(TextView(this).apply {
            text = android.text.SpannableString("AstroPointer").apply {
                setSpan(android.text.style.ForegroundColorSpan(accent), 5, 12, 0)
            }
            textSize = 26f
            setTextColor(fg)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        })
        column.addView(label("TÉLÉPHONE CAPTEUR", accent).apply { setPadding(0, dp(2), 0, dp(18)) })

        // ESP32
        val espCard = card("ESP32")
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        espDot = View(this).apply { layoutParams = LinearLayout.LayoutParams(dp(10), dp(10)).apply { rightMargin = dp(10) } }
        espText = value(18f)
        row.addView(espDot); row.addView(espText)
        espCard.addView(row)
        espDetail = small().also { espCard.addView(it) }
        column.addView(espCard)

        // Visée
        val aimCard = card("VISÉE · CAMÉRA ARRIÈRE")
        aimText = value(24f).apply { typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
        aimCard.addView(aimText)
        compassText = small().also { aimCard.addView(it) }
        column.addView(aimCard)

        // GPS
        val gpsCard = card("POSITION")
        gpsText = value(16f).also { gpsCard.addView(it) }
        column.addView(gpsCard)

        // Photos (pilotées depuis l'interface web)
        val photoCard = card("PHOTOS")
        photoText = value(18f).also { photoCard.addView(it) }
        photoDetail = small().also { photoCard.addView(it) }
        column.addView(photoCard)

        // Adresse manuelle
        val hostCard = card("ADRESSE DE L'ESP32")
        hostInput = EditText(this).apply {
            setText(hub.manualHost)
            hint = "automatique"
            setHintTextColor(muted)
            setTextColor(fg)
            textSize = 16f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_DONE
            background = rounded(bg, line, 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            setOnEditorActionListener { _, _, _ -> applyHost(); false }
        }
        hostCard.addView(hostInput)
        hostCard.addView(small().apply { text = "Laisse vide : recherche automatique (point d'accès 192.168.4.1 ou réseau maison)." })
        hostCard.addView(button("Appliquer", false) { applyHost() })
        column.addView(hostCard)

        column.addView(button("Écran noir", true) { setBlackout(true) }.apply {
            (layoutParams as LinearLayout.LayoutParams).topMargin = dp(6)
        })
        column.addView(small().apply {
            text = "Fixe le téléphone sur la monture, caméra arrière vers le ciel, et laisse l'app ouverte. " +
                "Pilote ensuite depuis un PC, une tablette ou un autre téléphone : ouvre http://192.168.4.1 " +
                "(point d'accès) ou http://astropointer.local (réseau maison) dans un navigateur."
            setPadding(0, dp(16), 0, 0)
        })

        val scroll = ScrollView(this).apply { setBackgroundColor(bg); addView(column) }

        blackout = TextView(this).apply {
            setBackgroundColor(Color.BLACK)
            text = "Toucher pour réveiller"
            setTextColor(Color.parseColor("#1A1A1A"))
            gravity = Gravity.CENTER
            visibility = View.GONE
            setOnClickListener { setBlackout(false) }
        }

        return FrameLayout(this).apply {
            addView(scroll, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(blackout, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
    }

    private fun applyHost() {
        hub.manualHost = hostInput.text.toString().trim()
        getSharedPreferences("astropointer", MODE_PRIVATE).edit().putString("host", hub.manualHost).apply()
        hub.reconnect()
        hostInput.clearFocus()
        (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager)
            .hideSoftInputFromWindow(hostInput.windowToken, 0)
    }

    private fun card(title: String) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(surface, line, 16)
        setPadding(dp(16), dp(14), dp(16), dp(16))
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { bottomMargin = dp(12) }
        addView(label(title, muted).apply { setPadding(0, 0, 0, dp(8)) })
    }

    private fun label(t: String, color: Int) = TextView(this).apply {
        text = t
        textSize = 11f
        letterSpacing = 0.1f
        setTextColor(color)
    }

    private fun value(size: Float) = TextView(this).apply {
        textSize = size
        setTextColor(fg)
        fontFeatureSettings = "tnum"
    }

    private fun small() = TextView(this).apply {
        textSize = 13f
        setTextColor(muted)
        setPadding(0, dp(6), 0, 0)
    }

    private fun button(t: String, primary: Boolean, onClick: () -> Unit) = Button(this).apply {
        text = t
        isAllCaps = false
        textSize = 15f
        setTextColor(if (primary) Color.parseColor("#1B1203") else fg)
        background = rounded(if (primary) accent else Color.parseColor("#121929"), if (primary) accent else line, 12)
        stateListAnimator = null
        layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, dp(48)).apply { topMargin = dp(10) }
        setOnClickListener { onClick() }
    }

    private fun rounded(fill: Int, stroke: Int, radiusDp: Int) = GradientDrawable().apply {
        setColor(fill)
        setStroke(dp(1), stroke)
        cornerRadius = dp(radiusDp).toFloat()
    }

    private fun setDot(v: View, color: Int) {
        v.background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
    }
}
