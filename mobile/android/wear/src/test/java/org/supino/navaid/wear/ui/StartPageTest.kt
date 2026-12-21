package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.supino.navaid.wear.NavState

// Opened with nothing from the phone: the map, not a card that only says "No data from phone";
// the card once the picture comes, unless the pilot moved on.
class StartPageTest {
    @Test fun theMapIsTheFirstPage() {
        assertEquals(0, PAGE_MAP)
        assertEquals(listOf(0, 1, 2, 3, 4), listOf(PAGE_MAP, PAGE_CARD, PAGE_CDI, PAGE_INFO, PAGE_NEAREST))
    }

    @Test fun opensOnTheMapWithoutThePhone() {
        assertEquals(PAGE_MAP, startPage(View.Waiting))
        assertEquals(PAGE_MAP, startPage(View.Gone))
        assertEquals(PAGE_MAP, startPage(View.NoFix))
        val nav = NavState.parse("""{"v":1,"fix":true,"t":1}""")!!
        assertEquals(PAGE_CARD, startPage(View.Live(nav)))
        assertEquals(PAGE_CARD, startPage(View.Live(nav, ageSec = 30)))
    }

    @Test fun theCardOnceThePhoneStarts() {
        assertEquals(PAGE_CARD, followPhone(PAGE_MAP, PAGE_MAP, live = true))
        assertNull(followPhone(PAGE_MAP, PAGE_MAP, live = false))
        assertNull(followPhone(null, PAGE_MAP, live = true))          // the pilot chose the map
        assertNull(followPhone(PAGE_CARD, PAGE_CARD, live = true))
    }
}
