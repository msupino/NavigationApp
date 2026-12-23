package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// The watch's own QNH, without the phone: the nearest station with a current METAR in the
// weather file the app reads (wx-data/wx.json), to the watch's last known position. The same
// rules as the phone's (docs/app/watch-extras.js qnhNear) and the Apple Watch's (QnhFeedTests).
class QnhFeedTest {
    private val now = 1_766_390_400_000L
    private fun st(icao: String, lat: Double, lon: Double, hPa: Any?, obsMin: Long) =
        """"$icao":{"metar":{"icaoId":"$icao","obsTime":${(now - obsMin * 60_000) / 1000},"altim":$hPa,"lat":$lat,"lon":$lon}}"""
    private fun file(vararg s: String) = """{"generatedAt":"x","stations":{${s.joinToString(",")}}}"""
    private val haifa = Qnh.Pos(32.81, 35.04)

    @Test fun picksTheNearestCurrentStation() {
        val f = file(st("LLBG", 32.011, 34.887, 1018, 20), st("LLHA", 32.809, 35.043, 1013, 30))
        val q = QnhFeed.nearest(f, haifa, now)!!
        assertEquals("LLHA", q.icao)
        assertEquals("29.91", q.inHg)              // 1013 / 33.8639
        assertEquals(now - 30 * 60_000, q.at)
    }

    @Test fun skipsOldAndImplausibleReports() {
        // Older than 75 minutes (the phone's wxStaleAfterMin) or outside 900..1100 hPa: no setting.
        val f = file(st("LLHA", 32.809, 35.043, 1013, 80), st("LLIB", 32.98, 35.57, 1200, 5), st("LLBG", 32.011, 34.887, 1018, 20))
        assertEquals("LLBG", QnhFeed.nearest(f, haifa, now)!!.icao)
        assertNull(QnhFeed.nearest(file(st("LLHA", 32.809, 35.043, 1013, 80)), haifa, now))
        assertNull(QnhFeed.nearest(file(st("LLHA", 32.809, 35.043, "null", 5)), haifa, now))
    }

    @Test fun nothingFromABrokenFile() {
        assertNull(QnhFeed.nearest("not json", haifa, now))
        assertNull(QnhFeed.nearest(null, haifa, now))
        assertNull(QnhFeed.nearest("""{"stations":{}}""", haifa, now))
    }

    @Test fun aStationsPositionStandsInForAFix() {
        val f = file(st("LLHA", 32.809, 35.043, 1013, 30))
        assertEquals(Qnh.Pos(32.809, 35.043), QnhFeed.stationPos(f, "llha"))
        assertNull(QnhFeed.stationPos(f, "LLBG"))
        assertNull(QnhFeed.stationPos(f, null))
    }

    @Test fun positionPrefersARecentFixThenTheStations() {
        val f = file(st("LLHA", 32.809, 35.043, 1013, 30), st("LLBG", 32.011, 34.887, 1018, 20))
        val fix = Qnh.Fix(31.0, 34.0, now - 60 * 60_000)
        assertEquals(Qnh.Pos(31.0, 34.0), QnhFeed.position(f, fix, "LLHA", "LLBG", now))
        // A fix older than 6 hours says little about where the watch is now.
        val old = Qnh.Fix(31.0, 34.0, now - 7 * 3_600_000)
        assertEquals(Qnh.Pos(32.809, 35.043), QnhFeed.position(f, old, "LLHA", "LLBG", now))
        assertEquals(Qnh.Pos(32.011, 34.887), QnhFeed.position(f, null, null, "LLBG", now))
        assertNull(QnhFeed.position(f, null, null, null, now))
    }

    @Test fun theNewerReportWins() {
        val a = Qnh.Value("LLHA", "29.91", now - 30 * 60_000)
        val b = Qnh.Value("LLBG", "30.06", now - 10 * 60_000)
        assertEquals(b, Qnh.newer(a, b))
        assertEquals(b, Qnh.newer(b, a))
        assertEquals(a, Qnh.newer(a, null))
        assertEquals(a, Qnh.newer(null, a))
        assertNull(Qnh.newer(null, null))
    }

    @Test fun theWatchsOwnValueKeepsAndExpires() {
        val v = Qnh.Value("LLHA", "29.91", now - 30 * 60_000)
        assertEquals(v, Qnh.fromOwn(Qnh.toOwn(v), now))
        assertNull(Qnh.fromOwn(Qnh.toOwn(v), now + 61 * 60_000))   // past 90 minutes since the report
        assertNull(Qnh.fromOwn("garbage", now))
        assertNull(Qnh.fromOwn(null, now))
    }
}
