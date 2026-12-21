package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.supino.navaid.wear.NavState

// Opened with nothing from the phone: the map, not a card that only says "No data from phone";
// the card once the picture comes, unless the pilot moved on.
class StartPageTest {
    @Test fun opensOnTheMapWithoutThePhone() {
        assertEquals(PAGE_MAP, startPage(View.Waiting))
        assertEquals(PAGE_MAP, startPage(View.Gone))
        assertEquals(PAGE_MAP, startPage(View.NoFix))
        val nav = NavState.parse("""{"v":1,"fix":true,"t":1}""")!!
        assertEquals(0, startPage(View.Live(nav)))
        assertEquals(0, startPage(View.Live(nav, ageSec = 30)))
    }

    @Test fun theCardOnceThePhoneStarts() {
        assertEquals(0, followPhone(PAGE_MAP, PAGE_MAP, live = true))
        assertNull(followPhone(PAGE_MAP, PAGE_MAP, live = false))
        assertNull(followPhone(null, PAGE_MAP, live = true))          // the pilot chose the map
        assertNull(followPhone(0, 0, live = true))
    }
}
