package io.github.seguierjonathan.astropointer.phone

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Connexion WebSocket à l'ESP32, avec recherche automatique :
 *  1. adresse saisie à la main (si renseignée)
 *  2. ESP32 annoncé sur le réseau (mDNS « _astropointer._tcp », mode réseau maison)
 *  3. 192.168.4.1 (mode point d'accès de l'ESP32)
 */
class HubClient(context: Context, private val events: Events) {

    interface Events {
        fun onConnection(state: State, host: String?)
        fun onMessage(msg: JSONObject)
    }

    enum class State { SEARCHING, CONNECTING, CONNECTED }

    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .pingInterval(5, TimeUnit.SECONDS)
        .build()
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val multicastLock = (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
        .createMulticastLock("astropointer").apply { setReferenceCounted(false) }

    var manualHost: String = ""
    @Volatile private var discoveredHost: String? = null
    private var attempt = 0
    private var socket: WebSocket? = null
    private var running = false

    @Volatile var state = State.SEARCHING
        private set
    @Volatile var host: String? = null
        private set

    // Le point d'accès de l'ESP32 n'a pas d'accès internet : sans précaution, Android envoie
    // le trafic par les données mobiles. On attache donc l'app au réseau Wi-Fi.
    private val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val wifiCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            connectivity.bindProcessToNetwork(network)
            main.post { if (running && state != State.CONNECTED) reconnect() }
        }
        override fun onLost(network: Network) {
            if (connectivity.boundNetworkForProcess == network) connectivity.bindProcessToNetwork(null)
        }
    }

    fun start() {
        running = true
        multicastLock.acquire()
        runCatching {
            connectivity.registerNetworkCallback(
                NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build(), wifiCallback)
        }
        startDiscovery()
        connectNext()
    }

    fun stop() {
        running = false
        main.removeCallbacksAndMessages(null)
        socket?.close(1000, "fin")
        socket = null
        runCatching { nsd.stopServiceDiscovery(discoveryListener) }
        runCatching { connectivity.unregisterNetworkCallback(wifiCallback) }
        connectivity.bindProcessToNetwork(null)
        multicastLock.release()
    }

    /** Relance la connexion (après changement d'adresse manuelle). */
    fun reconnect() {
        socket?.cancel()
        socket = null
        attempt = 0
        main.removeCallbacksAndMessages(null)
        connectNext()
    }

    fun send(json: JSONObject): Boolean =
        state == State.CONNECTED && socket?.send(json.toString()) == true

    private fun candidates(): List<String> = buildList {
        if (manualHost.isNotBlank()) add(manualHost.trim())
        else {
            discoveredHost?.let { add(it) }
            add("192.168.4.1")
        }
    }

    private fun connectNext() {
        if (!running) return
        val list = candidates()
        val target = list[attempt % list.size]
        attempt++
        setState(State.CONNECTING, target)
        val request = Request.Builder().url("ws://$target/ws").build()
        socket = http.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                main.post {
                    if (webSocket !== socket) return@post
                    attempt = 0
                    // on recommence par la même adresse si la connexion se perd
                    if (list.size > 1) attempt = list.indexOf(target)
                    webSocket.send(JSONObject()
                        .put("type", "hello").put("role", "phone")
                        .put("name", "${Build.MANUFACTURER} ${Build.MODEL}").toString())
                    setState(State.CONNECTED, target)
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
                main.post { events.onMessage(msg) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = retry(webSocket)
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = retry(webSocket)
        })
    }

    private fun retry(webSocket: WebSocket) {
        main.post {
            if (webSocket !== socket || !running) return@post
            socket = null
            setState(State.SEARCHING, null)
            main.postDelayed({ connectNext() }, 1500)
        }
    }

    private fun setState(s: State, h: String?) {
        state = s
        host = h
        events.onConnection(s, h)
    }

    // ───── Découverte mDNS (mode réseau maison) ─────

    private val discoveryListener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) {}
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
        override fun onServiceLost(service: NsdServiceInfo) {}
        override fun onServiceFound(service: NsdServiceInfo) {
            @Suppress("DEPRECATION")
            nsd.resolveService(service, object : NsdManager.ResolveListener {
                override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) {}
                override fun onServiceResolved(info: NsdServiceInfo) {
                    @Suppress("DEPRECATION")
                    val address = info.host?.hostAddress ?: return
                    val found = if (info.port == 80) address else "$address:${info.port}"
                    main.post {
                        val isNew = discoveredHost != found
                        discoveredHost = found
                        // trouvé pendant qu'on tentait 192.168.4.1 : on bascule tout de suite
                        if (isNew && state != State.CONNECTED && manualHost.isBlank()) reconnect()
                    }
                }
            })
        }
    }

    private fun startDiscovery() {
        runCatching { nsd.discoverServices("_astropointer._tcp.", NsdManager.PROTOCOL_DNS_SD, discoveryListener) }
    }
}
