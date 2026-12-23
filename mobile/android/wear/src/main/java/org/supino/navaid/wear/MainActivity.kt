package org.supino.navaid.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import androidx.wear.ambient.AmbientLifecycleObserver
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import org.supino.navaid.wear.ui.NavAidWearApp

class MainActivity : ComponentActivity() {
    private lateinit var repo: NavRepository
    // The watch dims after its timeout. During a flight (the app says so: ui stayOn) the app stays
    // on screen, its card dimmed (ui AmbientCard); otherwise it goes back to the watch face, as
    // before.
    private val ambient = MutableStateFlow(false)
    @Volatile private var flying = false
    private val ambientObserver = AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) {
            if (flying) ambient.value = true else moveTaskToBack(true)
        }
        override fun onExitAmbient() { ambient.value = false }
    })

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()             // the icon on black while the app starts (Theme.NavAid.Starting)
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambientObserver)
        repo = NavRepository(this)
        val tiles = TileStore(java.io.File(filesDir, "tiles"), lifecycleScope)
        val own = OwnLocation(this)
        setContent { NavAidWearApp(repo.state, tiles, own, repo.loaded, ambient, onStayOn = { flying = it }) }
    }

    override fun onResume() {
        super.onResume()
        repo.start()
        lifecycleScope.launch { repo.loadCurrent() }
        // The QNH on the face, fetched by the watch itself while the app is open (and its
        // location usable): the complication shows it at once.
        lifecycleScope.launch { if (QnhStore.refresh(this@MainActivity)) NavListenerService.refreshSurfaces(this@MainActivity) }
    }

    override fun onPause() {
        repo.stop()
        super.onPause()
    }
}
