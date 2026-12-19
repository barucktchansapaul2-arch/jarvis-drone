package app.jarvis.relais

import android.app.Application
import android.content.Context

class Jarvis : Application() {
    /** Dernier rempart et drone : un seul exemplaire, plus durable que l'écran. */
    val garde = Garde()
    val drone by lazy { Drone(this, garde) }

    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        // Déverrouille les classes du kit DJI ; inutile sans clé (essai avec le drone virtuel).
        if (BuildConfig.CLE_DJI) com.cySdkyc.clx.Helper.install(this)
    }
}
