package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The extra pages' figures and the alerts (docs/app/watch-extras.js), as the watch reads them.
class ExtrasTest {
    private val json = """
        {"v":1,"fix":true,"t":1000,"lat":32.18,"lng":34.9,"gs":100,"alt":2700,"altPlan":2500,
         "cdi":{"crsMag":85,"crsTrue":90,"xteNm":-0.42},
         "freq":{"now":"122.20","next":"120.50","nextAt":"MID"},
         "destFreq":{"twr":"118.40","atis":""},
         "wx":{"dirMag":275,"kt":12,"gust":22,"visKm":8,"ceilFt":1200,"rwy":"27","xwKt":4,"xwSide":"L","below":true,"ageMin":35},
         "nearest":[{"icao":"LLHZ","name":"Herzliya","brgMag":265,"distNm":2.1,"eteSec":76},{"icao":"","distNm":3}],
         "flight":{"offAt":500,"onAt":null},
         "log":[{"offAt":100,"onAt":200,"from":"LLHZ","to":"LLBG"}],
         "fuel":{"everyMin":30,"nextAt":1800500},
         "airspace":{"name":"LLP03","kind":"prohibited","inSec":40,"h24":true},
         "alert":{"id":7,"at":900,"kind":"altDev","ft":200}}
    """.trimIndent()

    @Test fun parsesEveryExtra() {
        val n = NavState.parse(json)!!
        assertEquals(NavState.Cdi(85, 90, -0.42), n.cdi)
        assertEquals(NavState.Freq("122.20", "120.50", "MID"), n.freq)
        assertEquals(NavState.DestFreq("118.40", ""), n.destFreq)
        assertEquals(1200, n.wx!!.ceilFt)
        assertTrue(n.wx!!.below)
        assertEquals("27", n.wx!!.rwy)
        // A field without an identifier is dropped, not shown blank.
        assertEquals(listOf(NavState.Field("LLHZ", "Herzliya", 265, 2.1, 76)), n.nearest)
        assertEquals(NavState.Flight(500, null), n.flight)
        assertEquals(listOf(NavState.LogEntry(100, 200, "LLHZ", "LLBG")), n.log)
        assertEquals(NavState.Fuel(30, 1_800_500), n.fuel)
        assertEquals(NavState.Airspace("LLP03", "prohibited", 40, true), n.airspace)
        assertEquals(NavState.Alert(7, 900, "altDev", ft = 200), n.alert)
    }

    @Test fun anOlderPhoneSendsNoneOfThem() {
        val n = NavState.parse("""{"v":1,"fix":true,"t":1}""")!!
        assertNull(n.cdi); assertNull(n.wx); assertNull(n.alert); assertNull(n.flight)
        assertTrue(n.nearest.isEmpty()); assertTrue(n.log.isEmpty())
    }

    @Test fun theNeedleSwingsTowardTheCourse() {
        assertEquals(0f, Fmt.needle(0.0), 1e-6f)
        // Right of the leg by 1 NM: the course is to the left, half scale.
        assertEquals(-0.5f, Fmt.needle(1.0), 1e-6f)
        assertEquals(1f, Fmt.needle(-5.0), 1e-6f)          // pinned at full scale
        assertEquals("0.4 NM L", Fmt.xte(-0.42))
        assertEquals("1.2 NM R", Fmt.xte(1.24))
        assertEquals("0.0 NM", Fmt.xte(0.01))
        assertEquals("10+ km", Fmt.vis(12.0)); assertEquals("8 km", Fmt.vis(8.0)); assertEquals("0.8 km", Fmt.vis(0.8))
    }

    @Test fun windAndTimes() {
        assertEquals("275°/12G22", Fmt.wind(275, 12, 22))
        assertEquals("VRB/04", Fmt.wind(null, 4, null))
        assertEquals("CALM", Fmt.wind(270, 0, null))
        assertEquals("1:07", Fmt.hm(67 * 60_000L))
    }

    @Test fun anAlertBuzzesOnceWhileFresh() {
        val a = NavState.Alert(3, 10_000, "wpSoon", "MID", sec = 50)
        assertTrue(Alerts.shouldBuzz(a, null, 12_000))
        assertTrue(Alerts.shouldBuzz(a, 2, 12_000))
        assertFalse(Alerts.shouldBuzz(a, 3, 12_000))                  // already buzzed
        assertTrue(Alerts.shouldBuzz(a, 9, 12_000))                   // the phone app restarted
        assertFalse(Alerts.shouldBuzz(a, null, 10_000 + Alerts.FRESH_MS + 1))   // old news
        assertFalse(Alerts.shouldBuzz(null, null, 0))
        assertTrue(Alerts.bannerShown(a, 15_000))
        assertFalse(Alerts.bannerShown(a, 10_000 + Alerts.BANNER_MS + 1))
    }

    @Test fun alertWords() {
        val str: (Int, Array<out Any>) -> String = { id, args -> "$id:" + args.joinToString(",") }
        val fsi = { s: String -> "⁨$s⁩" }
        assertEquals("${R.string.alert_wp_soon}:${fsi("MID")},\u20660:50\u2069", Alerts.text(NavState.Alert(1, 0, "wpSoon", "MID", sec = 50), str))
        assertEquals("${R.string.alert_alt_low}:300", Alerts.text(NavState.Alert(1, 0, "altDev", ft = -300), str))
        assertEquals("${R.string.alert_alt_high}:200", Alerts.text(NavState.Alert(1, 0, "altDev", ft = 200), str))
        assertEquals("${R.string.alert_airspace_inside}:${fsi("LLP03")}", Alerts.text(NavState.Alert(1, 0, "airspace", "LLP03", sec = 0), str))
        assertEquals("${R.string.alert_fuel}:30", Alerts.text(NavState.Alert(1, 0, "fuel", min = 30), str))
        assertTrue(Alerts.urgent(NavState.Alert(1, 0, "airspace")))
        assertFalse(Alerts.urgent(NavState.Alert(1, 0, "fuel")))
        val cmd = org.json.JSONObject(PhoneCommands.directJson("LLHZ", at = 1234L))
        assertEquals(1234L, cmd.getLong("at"))
        assertEquals("direct", cmd.getString("cmd"))
        assertEquals("LLHZ", cmd.getString("icao"))
    }
}
