package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Test

// The app always opens on the map: it draws from the watch's own GPS and the last route, so it
// needs nothing from the phone, and it stays put when the phone's picture comes (it used to open
// on whatever the empty first moment said, then jump a second later).
class StartPageTest {
    @Test fun theMapIsTheFirstPage() {
        assertEquals(0, PAGE_MAP)
        assertEquals(listOf(0, 1, 2, 3, 4), listOf(PAGE_MAP, PAGE_CARD, PAGE_CDI, PAGE_INFO, PAGE_NEAREST))
    }

    @Test fun opensOnTheMapWhateverThePhoneSends() {
        assertEquals(PAGE_MAP, START_PAGE)
    }
}
