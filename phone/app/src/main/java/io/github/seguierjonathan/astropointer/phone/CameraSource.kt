package io.github.seguierjonathan.astropointer.phone

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.DngCreator
import android.hardware.camera2.TotalCaptureResult
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Size
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToLong

/**
 * Prise de vue en pose manuelle avec la caméra arrière (Camera2) :
 * temps de pose, ISO, mise au point à l'infini, balance des blancs fixe,
 * séries de N photos (brutes « light » ou noires « dark ») avec un intervalle.
 *
 * Les photos sont enregistrées dans [dir] (JPEG, et DNG si demandé et possible),
 * avec une vignette dans [dir]/thumbs, et servies par [PhotoServer].
 * Les évènements sont envoyés via [emit] (relayés aux pilotes par l'ESP32).
 */
class CameraSource(
    context: Context,
    val dir: File,
    private val emit: (JSONObject) -> Unit,
) {
    data class Params(
        val expMs: Double,
        val iso: Int,
        val count: Int,
        val intervalS: Double,
        val dark: Boolean,
        val label: String,
        val raw: Boolean,
    )

    private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private val thread = HandlerThread("camera").apply { start() }
    private val handler = Handler(thread.looper)
    private val thumbs = File(dir, "thumbs").apply { mkdirs() }

    private val cameraId: String? = runCatching {
        manager.cameraIdList.firstOrNull {
            manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
        } ?: manager.cameraIdList.firstOrNull()
    }.getOrNull()
    private val chars: CameraCharacteristics? = cameraId?.let { runCatching { manager.getCameraCharacteristics(it) }.getOrNull() }

    // ───── Capacités ─────
    private val capabilities = chars?.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)?.toSet() ?: emptySet()
    val manual = CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR in capabilities
    val rawSupported = CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_RAW in capabilities
    private val expRange = chars?.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)
    private val maxFrame = chars?.get(CameraCharacteristics.SENSOR_INFO_MAX_FRAME_DURATION)
    private val isoRange = chars?.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)
    val expMinMs: Double get() = (expRange?.lower ?: 1_000_000L) / 1e6
    /** Pose maximale réellement possible (limitée aussi par la durée d'image maximale). */
    val expMaxMs: Double get() {
        val e = expRange?.upper ?: 100_000_000L
        val f = maxFrame ?: e
        return minOf(e, f) / 1e6
    }
    val isoMin: Int get() = isoRange?.lower ?: 100
    val isoMax: Int get() = isoRange?.upper ?: 800
    private val jpegSize: Size? = chars?.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        ?.getOutputSizes(ImageFormat.JPEG)?.maxByOrNull { it.width.toLong() * it.height }
    private val rawSize: Size? = chars?.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        ?.getOutputSizes(ImageFormat.RAW_SENSOR)?.maxByOrNull { it.width.toLong() * it.height }
    private val minFocus = chars?.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f

    // ───── État ─────
    @Volatile var permission = false
    @Volatile var busy = false
        private set
    @Volatile var progress = ""
        private set
    @Volatile private var stopRequested = false

    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var jpegReader: ImageReader? = null
    private var rawReader: ImageReader? = null
    private var sessionRaw = false

    // Photo en cours
    private var params: Params? = null
    private var index = 0
    private var baseName = ""
    private var pendingJpeg = false
    private var pendingRaw: Image? = null
    private var pendingResult: TotalCaptureResult? = null
    private var waitRaw = false
    private var watchdog: Runnable? = null

    fun capsJson(ip: String?, port: Int): JSONObject = JSONObject()
        .put("type", "camera")
        .put("ok", cameraId != null && permission)
        .put("permission", permission)
        .put("manual", manual)
        .put("raw", rawSupported)
        .put("expMin", expMinMs)
        .put("expMax", expMaxMs)
        .put("isoMin", isoMin)
        .put("isoMax", isoMax)
        .put("width", jpegSize?.width ?: 0)
        .put("height", jpegSize?.height ?: 0)
        .put("busy", busy)
        .put("ip", ip ?: JSONObject.NULL)
        .put("port", port)

    fun photoCount(): Int = dir.listFiles()?.count { it.isFile && it.name.endsWith(".jpg") } ?: 0

    // ───── Séries ─────

    fun start(p: Params) {
        handler.post {
            if (busy) { emit(seq("error", "une série est déjà en cours")); return@post }
            if (cameraId == null) { emit(seq("error", "pas d'appareil photo")); return@post }
            if (!permission) { emit(seq("error", "autorisation caméra refusée sur le téléphone")); return@post }
            params = p.copy(
                expMs = p.expMs.coerceIn(expMinMs, expMaxMs),
                iso = p.iso.coerceIn(isoMin, isoMax),
                count = p.count.coerceIn(1, 999),
                raw = p.raw && rawSupported && manual,
            )
            busy = true
            stopRequested = false
            index = 0
            emit(seq("started", null))
            ensureSession { ok -> if (ok) shoot() else finish("error", "ouverture de la caméra impossible") }
        }
    }

    fun stop() { stopRequested = true }

    fun delete(names: List<String>): Int {
        var n = 0
        for (name in names) {
            if (!PhotoServer.safeName(name)) continue
            if (File(dir, name).delete()) n++
            File(thumbs, name.substringBeforeLast('.') + ".jpg").takeIf { name.endsWith(".jpg") }?.delete()
        }
        return n
    }

    fun release() {
        handler.post { closeCamera() }
        thread.quitSafely()
    }

    private fun seq(state: String, msg: String?) = JSONObject()
        .put("type", "seq").put("state", state).put("index", index).put("count", params?.count ?: 0)
        .apply { if (msg != null) put("msg", msg) }

    private fun finish(state: String, msg: String?) {
        watchdog?.let { handler.removeCallbacks(it) }
        busy = false
        progress = when (state) {
            "done" -> "Série terminée ($index photos)"
            "stopped" -> "Série arrêtée ($index photos)"
            else -> "Erreur : $msg"
        }
        emit(seq(state, msg))
        closeCamera()
    }

    // ───── Caméra ─────

    @SuppressLint("MissingPermission") // vérifiée par [permission]
    private fun ensureSession(done: (Boolean) -> Unit) {
        val wantRaw = params?.raw == true
        if (session != null && sessionRaw == wantRaw) { done(true); return }
        closeCamera()
        val size = jpegSize ?: run { done(false); return }
        jpegReader = ImageReader.newInstance(size.width, size.height, ImageFormat.JPEG, 2).apply {
            setOnImageAvailableListener({ r -> r.acquireNextImage()?.let { onJpeg(it) } }, handler)
        }
        if (wantRaw && rawSize != null) {
            rawReader = ImageReader.newInstance(rawSize.width, rawSize.height, ImageFormat.RAW_SENSOR, 2).apply {
                setOnImageAvailableListener({ r -> r.acquireNextImage()?.let { onRaw(it) } }, handler)
            }
        }
        sessionRaw = rawReader != null
        try {
            manager.openCamera(cameraId!!, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    device = camera
                    val surfaces = listOfNotNull(jpegReader?.surface, rawReader?.surface)
                    @Suppress("DEPRECATION")
                    camera.createCaptureSession(surfaces, object : CameraCaptureSession.StateCallback() {
                        override fun onConfigured(s: CameraCaptureSession) { session = s; done(true) }
                        override fun onConfigureFailed(s: CameraCaptureSession) { done(false) }
                    }, handler)
                }
                override fun onDisconnected(camera: CameraDevice) { camera.close(); if (device === camera) device = null }
                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    if (device === camera) device = null
                    session = null
                    if (busy) finish("error", "caméra indisponible ($error)") else done(false)
                }
            }, handler)
        } catch (e: Exception) {
            Log.e(TAG, "openCamera", e)
            done(false)
        }
    }

    private fun closeCamera() {
        runCatching { session?.close() }
        runCatching { device?.close() }
        runCatching { jpegReader?.close() }
        runCatching { rawReader?.close() }
        session = null; device = null; jpegReader = null; rawReader = null
    }

    private fun shoot() {
        val p = params ?: return
        if (stopRequested) { finish("stopped", null); return }
        if (index >= p.count) { finish("done", null); return }
        val s = session ?: run { finish("error", "session fermée"); return }
        val dev = device ?: run { finish("error", "caméra fermée"); return }

        index++
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        val expLabel = p.expMs.roundToLong().coerceAtLeast(0)
        baseName = "${p.label}_${if (p.dark) "D" else "L"}_${stamp}_${"%03d".format(index)}_${expLabel}ms_ISO${p.iso}"
        pendingJpeg = true
        waitRaw = rawReader != null
        pendingRaw = null
        pendingResult = null

        val template = if (manual) CameraDevice.TEMPLATE_MANUAL else CameraDevice.TEMPLATE_STILL_CAPTURE
        val req = dev.createCaptureRequest(template).apply {
            addTarget(jpegReader!!.surface)
            rawReader?.let { addTarget(it.surface) }
            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
            if (manual) {
                val ns = (p.expMs * 1e6).roundToLong()
                set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF)
                set(CaptureRequest.SENSOR_EXPOSURE_TIME, ns)
                set(CaptureRequest.SENSOR_SENSITIVITY, p.iso)
                set(CaptureRequest.SENSOR_FRAME_DURATION, ns)
            }
            if (minFocus > 0f) {   // objectif à mise au point réglable : infini
                set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
                set(CaptureRequest.LENS_FOCUS_DISTANCE, 0f)
            }
            set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_DAYLIGHT)
            set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF)
            set(CaptureRequest.JPEG_QUALITY, 95.toByte())
            set(CaptureRequest.JPEG_ORIENTATION, 0)
        }.build()

        progress = "Pose $index/${p.count}"
        emit(JSONObject().put("type", "shot").put("state", "exposing")
            .put("index", index).put("count", p.count).put("exp", p.expMs).put("iso", p.iso).put("dark", p.dark))

        // Garde-fou : certaines caméras ne rendent jamais l'image
        val timeout = (p.expMs * 2 + 15_000).roundToLong()
        watchdog = Runnable { if (busy && pendingJpeg) finish("error", "pas d'image reçue de la caméra") }
            .also { handler.postDelayed(it, timeout) }

        try {
            s.capture(req, object : CameraCaptureSession.CaptureCallback() {
                override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
                    pendingResult = result
                    tryWriteRaw()
                }
                override fun onCaptureFailed(session: CameraCaptureSession, request: CaptureRequest, failure: CaptureFailure) {
                    finish("error", "prise de vue échouée (${failure.reason})")
                }
            }, handler)
        } catch (e: Exception) {
            Log.e(TAG, "capture", e)
            finish("error", e.message ?: "prise de vue impossible")
        }
    }

    private fun onJpeg(image: Image) {
        if (!busy || !pendingJpeg) { image.close(); return }
        val file = File(dir, "$baseName.jpg")
        try {
            val buf = image.planes[0].buffer
            val bytes = ByteArray(buf.remaining()).also { buf.get(it) }
            FileOutputStream(file).use { it.write(bytes) }
            writeThumb(bytes, File(thumbs, "$baseName.jpg"))
        } catch (e: Exception) {
            Log.e(TAG, "jpeg", e)
        } finally {
            image.close()
        }
        pendingJpeg = false
        maybeNext()
    }

    private fun onRaw(image: Image) {
        if (!busy || !waitRaw) { image.close(); return }
        pendingRaw = image
        tryWriteRaw()
    }

    private fun tryWriteRaw() {
        val image = pendingRaw ?: return
        val result = pendingResult ?: return
        try {
            FileOutputStream(File(dir, "$baseName.dng")).use { out ->
                DngCreator(chars!!, result).use { it.writeImage(out, image) }
            }
        } catch (e: Exception) {
            Log.e(TAG, "dng", e)
        } finally {
            image.close()
            pendingRaw = null
        }
        waitRaw = false
        maybeNext()
    }

    private fun maybeNext() {
        if (pendingJpeg || waitRaw) return
        watchdog?.let { handler.removeCallbacks(it) }
        val p = params ?: return
        emit(JSONObject().put("type", "shot").put("state", "saved")
            .put("index", index).put("count", p.count).put("name", "$baseName.jpg")
            .put("dng", sessionRaw))
        progress = "Photo $index/${p.count} enregistrée"
        if (index >= p.count || stopRequested) { finish(if (stopRequested && index < p.count) "stopped" else "done", null); return }
        handler.postDelayed({ shoot() }, (p.intervalS * 1000).roundToLong().coerceAtLeast(0))
    }

    private fun writeThumb(jpeg: ByteArray, out: File) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= 480) sample *= 2
        val bmp = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: return
        FileOutputStream(out).use { bmp.compress(Bitmap.CompressFormat.JPEG, 80, it) }
        bmp.recycle()
    }

    companion object {
        private const val TAG = "AstroCamera"

        /** Nettoie l'étiquette (nom de la cible) pour un nom de fichier. */
        fun cleanLabel(s: String?): String {
            val t = java.text.Normalizer.normalize(s ?: "", java.text.Normalizer.Form.NFD)
                .replace(Regex("\\p{M}+"), "")
                .replace(Regex("[^A-Za-z0-9-]+"), "-")
                .trim('-')
                .take(24)
            return t.ifEmpty { "photo" }
        }
    }
}
