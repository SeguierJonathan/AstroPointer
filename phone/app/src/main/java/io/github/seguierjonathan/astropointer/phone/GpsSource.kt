package io.github.seguierjonathan.astropointer.phone

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper

/** Position GPS (sans les services Google : LocationManager suffit). */
class GpsSource(context: Context, private val onFix: (Location) -> Unit) : LocationListener {
    private val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager

    @Volatile var last: Location? = null
        private set

    @SuppressLint("MissingPermission") // permission vérifiée par MainActivity avant start()
    fun start() {
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            if (!lm.allProviders.contains(provider)) continue
            lm.getLastKnownLocation(provider)?.let { if (last == null) accept(it) }
            lm.requestLocationUpdates(provider, 2000L, 0f, this, Looper.getMainLooper())
        }
    }

    fun stop() = lm.removeUpdates(this)

    private fun accept(location: Location) {
        // On garde le GPS s'il est plus précis qu'une position réseau récente
        val prev = last
        if (prev != null && location.provider != prev.provider &&
            location.accuracy > prev.accuracy && location.time - prev.time < 60_000) return
        last = location
        onFix(location)
    }

    override fun onLocationChanged(location: Location) = accept(location)

    @Deprecated("Requis sur les anciennes versions d'Android")
    override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
}
