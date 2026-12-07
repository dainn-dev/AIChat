package com.aichat.keyboard.distribution

import com.aichat.keyboard.app.account.formatVnd
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DistributionPolicyTest {
    @Test
    fun `the GitHub build self-updates and links to wallet top-ups, the Play build does neither`() {
        val github = DistributionPolicy.of("github")
        assertTrue(github.selfUpdate)
        assertTrue(github.directPayments)
        assertEquals("https://chippi.dainn.online/billing", github.walletTopUpUrl)

        val play = DistributionPolicy.of("play")
        assertFalse(play.selfUpdate)
        assertFalse(play.directPayments)
        assertNull(play.walletTopUpUrl)
    }

    @Test
    fun `an unknown channel gets the restrictive Play rules`() {
        val unknown = DistributionPolicy.of("fdroid")
        assertFalse(unknown.selfUpdate)
        assertFalse(unknown.directPayments)
        assertNull(unknown.walletTopUpUrl)
    }

    @Test
    fun `prices read the Vietnamese way`() {
        assertEquals("29.000 ₫", formatVnd(29000))
        assertEquals("3.000.000.000 ₫", formatVnd(3_000_000_000L))
        assertEquals("0 ₫", formatVnd(0L))
    }
}
