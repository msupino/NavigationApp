package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

// The home-base summary the tile and the complication show when there is no flight: the phone
// widget's lines (HomeWidgetText.java), in the app's language, with Hebrew laid out right to left.
class HomeGlanceTest {
    private val utc = TimeZone.getTimeZone("UTC")
    private fun json(lang: String = "en", state: String = "open", below: Boolean = false, notams: Int = 2) = """
        {"v":1,"at":1766390400000,"lang":"$lang",
         "home":{"icao":"LLHZ","name":"${if (lang == "he") "הרצליה" else "Herzliya"}","state":"$state",
                 "until":"17:30","opens":"06:00","wind":{"dir":290,"kt":12,"gust":22},"ceilFt":1800,
                 "below":$below,"notams":$notams},
         "route":null}
    """.trimIndent()

    @Test fun noHomeBaseIsNothing() {
        assertNull(HomeGlance.parse("""{"v":1,"at":1,"lang":"en","home":null}"""))
        assertNull(HomeGlance.parse("not json"))
        assertNull(HomeGlance.parse(null))
    }

    @Test fun englishLines() {
        val h = HomeGlance.parse(json())!!
        // Wind and ceiling on lines of their own: one line does not fit a round face.
        assertEquals(listOf("LLHZ · Herzliya", "Open until 17:30", "Wind 290° 12G22 kt", "Ceiling 1800 ft", "2 new NOTAMs", "Updated 08:00"),
            HomeGlance.lines(h, utc).map { it.text })
        assertEquals(HomeGlance.Tone.OPEN, HomeGlance.lines(h, utc)[1].tone)
        assertEquals("OPEN", HomeGlance.short(h))
        assertEquals("LLHZ · Open until 17:30", HomeGlance.long(h))
    }

    @Test fun closedAndBelowMinimaWarnsInsteadOfNotams() {
        val h = HomeGlance.parse(json(state = "closed", below = true))!!
        val l = HomeGlance.lines(h, utc)
        assertEquals("Closed · opens 06:00", l[1].text)
        assertEquals(HomeGlance.Tone.CLOSED, l[1].tone)
        assertTrue(l.any { it.text == "Below minima" && it.tone == HomeGlance.Tone.WARN })
        assertEquals("CLSD", HomeGlance.short(h))
    }

    @Test fun hebrewIsRightToLeftWithCodesAndNumbersIsolated() {
        val h = HomeGlance.parse(json(lang = "he"))!!
        val l = HomeGlance.lines(h, utc).map { it.text }
        assertEquals("\u200F\u2066LLHZ\u2069 · הרצליה", l[0])
        assertEquals("\u200Fפתוח עד \u206617:30\u2069", l[1])
        assertEquals("\u200Fרוח \u2066290° 12G22 kt\u2069", l[2])
        assertEquals("\u200Fתקרה \u20661800 ft\u2069", l[3])
        assertEquals("\u200F2 הודעות \u2066NOTAM\u2069 חדשות", l[4])
        assertEquals("פתוח", HomeGlance.short(h))
    }

    // The phone quiet: the hours move on by themselves (the cases the phone's widget and the app
    // are held to as well), and weather past its age is not shown as current.
    @Test fun hoursMoveOnByThemselves() {
        val all = org.json.JSONObject(java.io.File("../../testdata/home-widget-cases.json").readText()).getJSONArray("hours")
        for (i in 0 until all.length()) {
            val c = all.getJSONObject(i)
            val want = c.getJSONObject("expect")
            val home = org.json.JSONObject().put("icao", "LLHZ").put("state", "open").put("until", "09:99")
                .put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo"))
            val h = HomeGlance.parse(org.json.JSONObject().put("home", home).toString(), c.getLong("now"))!!
            val name = c.getString("name")
            assertEquals(name, if (want.isNull("state")) null else want.getString("state"), h.state)
            assertEquals(name, if (want.isNull("until")) null else want.getString("until"), h.until)
        }
    }

    @Test fun oldWeatherIsNotShownAsCurrent() {
        val at = 1766390400000L
        val j = json(below = true).replace("\"below\"", "\"wxAt\":$at,\"check\":{\"wxMaxAgeMin\":90},\"below\"")
        assertEquals("Wind 290° 12G22 kt", HomeGlance.lines(HomeGlance.parse(j, at + 60_000)!!, utc)[2].text)
        val old = HomeGlance.lines(HomeGlance.parse(j, at + 91 * 60_000)!!, utc).map { it.text }
        assertEquals(listOf("LLHZ · Herzliya", "Open until 17:30", "No current weather", "2 new NOTAMs", "Updated 08:00"), old)
    }

    // No METAR at the home base: the nearest airfield's, each line under its code, no minima.
    @Test fun noMetarAtHomeShowsTheNearestUnderItsCode() {
        val at = 1766390400000L
        fun h(lang: String) = HomeGlance.parse("""{"at":$at,"lang":"$lang","home":{"icao":"LLHZ","below":true,"wind":null,"wxAt":null,
            "check":{"wxMaxAgeMin":90},"near":{"icao":"LLBG","wind":{"dir":290,"kt":12},"ceilFt":900,"wxAt":$at}}}""", at + 60_000)!!
        assertEquals(listOf("LLHZ", "Hours not known", "LLBG: Wind 290° 12 kt", "LLBG: Ceiling 900 ft", "Updated 08:00"),
            HomeGlance.lines(h("en"), utc).map { it.text })
        assertEquals("\u200F\u2066LLBG\u2069: רוח \u2066290° 12 kt\u2069", HomeGlance.lines(h("he"), utc)[2].text)
    }

    // The wind stays the home base's own, as a forecast; the ceiling is the nearest airfield's.
    @Test fun homeForecastWind() {
        val at = 1766390400000L
        val h = HomeGlance.parse("""{"at":$at,"lang":"en","home":{"icao":"LLHZ","wind":null,"wxAt":null,"check":{"wxMaxAgeMin":90},
            "fc":[[${at - 3_600_000},200,5,null],[$at,290,12,20]],"near":{"icao":"LLBG","wind":{"dir":90,"kt":3},"ceilFt":900,"wxAt":$at}}}""", at + 60_000)!!
        val l = HomeGlance.lines(h, utc).map { it.text }
        assertEquals("Forecast 290° 12G20 kt", l[2])
        assertEquals("LLBG: Ceiling 900 ft", l[3])
    }

    @Test fun theForecastHourAsShared() {
        val all = org.json.JSONObject(java.io.File("../../testdata/home-widget-cases.json").readText()).getJSONArray("forecast")
        for (i in 0 until all.length()) {
            val c = all.getJSONObject(i)
            val rows = c.getJSONArray("rows")
            val home = org.json.JSONObject().put("icao", "LLHZ").put("check", org.json.JSONObject().put("wxMaxAgeMin", 90)).put("fc", rows)
            val h = HomeGlance.parse(org.json.JSONObject().put("home", home).toString(), c.getLong("now"))!!
            val want = (0 until rows.length()).map { rows.getJSONArray(it) }.firstOrNull { !c.isNull("expect") && it.getLong(0) == c.getLong("expect") }
            assertEquals(c.getString("name"), want?.getInt(2), h.windKt)
        }
    }

    // Closed by NOTAM, and no opening promised that it cancels: the phone widgets' shared cases.
    @Test fun closedByNotamAsShared() {
        val all = org.json.JSONObject(java.io.File("../../testdata/home-widget-cases.json").readText()).getJSONArray("closedByNotam")
        for (i in 0 until all.length()) {
            val c = all.getJSONObject(i)
            val want = c.getJSONObject("expect")
            val home = org.json.JSONObject().put("icao", "LLHZ").put("check", org.json.JSONObject().put("runways", c.getJSONArray("runways")))
                .put("hours", c.getJSONArray("hours")).put("hoursTo", c.getLong("hoursTo")).put("rwyClosed", org.json.JSONArray().put(c.getJSONObject("closure")))
            val h = HomeGlance.parse(org.json.JSONObject().put("home", home).toString(), c.getLong("now"))!!
            assertEquals(c.getString("name"), want.getString("state"), h.state)
            assertEquals(c.getString("name"), want.getString("status"), HomeGlance.lines(h)[1].text)
        }
    }

    @Test fun everyRunwayClosedIsAClosedField() {
        val home = """{"home":{"icao":"LLHA","check":{"runways":["15/33"]},"hours":[{"t":0,"state":"open","until":"20:00"}],"hoursTo":9000,"rwyClosed":[{"ends":["15","33"],"from":1000,"to":2000}]}}"""
        assertEquals("closed", HomeGlance.parse(home, 1500)!!.state)
        assertEquals(null, HomeGlance.parse(home, 1500)!!.until)
        assertEquals("open", HomeGlance.parse(home, 2500)!!.state)
    }
}
