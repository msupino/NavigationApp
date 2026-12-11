package org.supino.navaid.wear

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import org.supino.navaid.wear.ui.NavAidWearApp

class MainActivity : ComponentActivity() {
    private lateinit var repo: NavRepository

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = NavRepository(this)
        val tiles = TileStore(java.io.File(filesDir, "tiles"), lifecycleScope)
        val own = OwnLocation(this)
        setContent { NavAidWearApp(repo.state, tiles, own) }
    }

    override fun onResume() {
        super.onResume()
        repo.start()
        lifecycleScope.launch { repo.loadCurrent() }
    }

    override fun onPause() {
        repo.stop()
        super.onPause()
    }
}
