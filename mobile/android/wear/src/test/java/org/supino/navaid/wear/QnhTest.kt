package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// QNH on the watch face: the nearest current METAR's, in inches with its ICAO, from the phone's
// home snapshot (docs/app/home-widget.js qnhPart). The same as the Apple Watch's (QnhTests).
class QnhTest {
    private val now = 1_766_390_400_000L
    private fun json(at: Long, inHg: String = "29.92") =
        """{"v":1,"at":$now,"lang":"en","home":null,"qnh":{"icao":"LLHA","inHg":"$inHg","hPa":1013,"at":$at}}"""

    @Test fun readsTheSetting() {
        val q = Qnh.parse(json(now - 10 * 60_000), now)!!
        assertEquals("LLHA", q.icao)
        assertEquals("29.92", q.inHg)
        assertEquals("29.92", Qnh.short(q))
        assertEquals("QNH 29.92 LLHA", Qnh.long(q))
        assertEquals(now - 10 * 60_000, q.at)
    }

    @Test fun anOldReportIsNotASetting() {
        // Past 90 minutes the watch shows nothing rather than an old pressure.
        assertNull(Qnh.parse(json(now - 91 * 60_000), now))
    }

    @Test fun nothingWhenThePhoneHasNone() {
        assertNull(Qnh.parse("""{"v":1,"at":1,"home":null,"qnh":null}""", now))
        assertNull(Qnh.parse("""{"v":1,"at":1,"home":null}""", now))
        assertNull(Qnh.parse("not json", now))
        assertNull(Qnh.parse(null, now))
        assertNull(Qnh.parse(json(now, inHg = ""), now))
    }
}
