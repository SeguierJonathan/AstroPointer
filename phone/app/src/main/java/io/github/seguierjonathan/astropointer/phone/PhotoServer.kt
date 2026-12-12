package io.github.seguierjonathan.astropointer.phone

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.OutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.concurrent.Executors

/**
 * Mini serveur http qui met les photos à disposition des appareils de pilotage,
 * en direct sur le réseau Wi-Fi (sans passer par l'ESP32, trop lent pour des images) :
 *
 *   GET /photos             liste JSON [{name, size, time, dng}]
 *   GET /photos/<nom>       fichier (JPEG ou DNG)
 *   GET /thumbs/<nom>.jpg   vignette ~480 px
 *
 * En-tête CORS « * » : la page de pilotage est servie par l'ESP32, autre origine.
 */
class PhotoServer(private val dir: File, val port: Int = PORT) {

    private val pool = Executors.newCachedThreadPool()
    private var server: ServerSocket? = null

    fun start() {
        if (server != null) return
        pool.execute {
            try {
                val s = ServerSocket(port)
                server = s
                while (!s.isClosed) {
                    val client = s.accept()
                    pool.execute { handle(client) }
                }
            } catch (e: Exception) {
                if (server?.isClosed != true) Log.e(TAG, "serveur", e)
            }
        }
    }

    fun stop() {
        runCatching { server?.close() }
        server = null
        pool.shutdownNow()
    }

    private fun handle(socket: Socket) = socket.use { s ->
        s.soTimeout = 15_000
        val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
        val requestLine = input.readLine() ?: return
        while (true) { val l = input.readLine() ?: break; if (l.isEmpty()) break }   // en-têtes ignorés
        val parts = requestLine.split(" ")
        if (parts.size < 2) return
        val method = parts[0]
        val path = URLDecoder.decode(parts[1].substringBefore('?'), "UTF-8")
        val out = BufferedOutputStream(s.getOutputStream(), 64 * 1024)

        if (method == "OPTIONS") { head(out, 204, "text/plain", 0); out.flush(); return }
        if (method != "GET") { text(out, 405, "méthode non gérée"); return }

        when {
            path == "/" || path == "/photos" -> json(out, list())
            path.startsWith("/photos/") -> file(out, File(dir, path.removePrefix("/photos/")))
            path.startsWith("/thumbs/") -> file(out, File(File(dir, "thumbs"), path.removePrefix("/thumbs/")))
            else -> text(out, 404, "introuvable")
        }
    }

    private fun list(): JSONArray {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".jpg") }?.sortedByDescending { it.lastModified() }
            ?: emptyList()
        return JSONArray().apply {
            for (f in files) put(JSONObject()
                .put("name", f.name)
                .put("size", f.length())
                .put("time", f.lastModified())
                .put("dng", File(dir, f.name.removeSuffix(".jpg") + ".dng").exists()))
        }
    }

    private fun file(out: OutputStream, f: File) {
        if (!safeName(f.name) || !f.isFile) { text(out, 404, "introuvable"); return }
        val type = if (f.name.endsWith(".dng")) "image/x-adobe-dng" else "image/jpeg"
        head(out, 200, type, f.length(), "Content-Disposition: inline; filename=\"${f.name}\"\r\nCache-Control: max-age=86400\r\n")
        f.inputStream().use { it.copyTo(out, 64 * 1024) }
        out.flush()
    }

    private fun json(out: OutputStream, body: Any) {
        val bytes = body.toString().toByteArray()
        head(out, 200, "application/json; charset=utf-8", bytes.size.toLong(), "Cache-Control: no-store\r\n")
        out.write(bytes); out.flush()
    }

    private fun text(out: OutputStream, code: Int, msg: String) {
        val bytes = msg.toByteArray()
        head(out, code, "text/plain; charset=utf-8", bytes.size.toLong())
        out.write(bytes); out.flush()
    }

    private fun head(out: OutputStream, code: Int, type: String, length: Long, extra: String = "") {
        val reason = mapOf(200 to "OK", 204 to "No Content", 404 to "Not Found", 405 to "Method Not Allowed")[code] ?: "OK"
        out.write(("HTTP/1.1 $code $reason\r\n" +
            "Content-Type: $type\r\n" +
            "Content-Length: $length\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
            "Connection: close\r\n" + extra + "\r\n").toByteArray(Charsets.ISO_8859_1))
    }

    companion object {
        const val PORT = 8181
        private const val TAG = "PhotoServer"

        fun safeName(name: String) =
            name.isNotEmpty() && !name.contains('/') && !name.contains('\\') && !name.startsWith(".")

        /** Adresse IPv4 du téléphone sur le Wi-Fi (pour que les pilotes viennent chercher les photos). */
        fun localIp(): String? = runCatching {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback }
                .sortedBy { if (it.name.startsWith("wlan")) 0 else 1 }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && it.isSiteLocalAddress }
                ?.hostAddress
        }.getOrNull()
    }
}
