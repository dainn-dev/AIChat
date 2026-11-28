package com.aichat.keyboard.distribution

import com.aichat.keyboard.app.account.CheckoutUrlPolicy
import com.aichat.keyboard.app.account.formatVnd
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DistributionPolicyTest {
    @Test
    fun `the GitHub build self-updates and sells credits, the Play build does neither`() {
        val github = DistributionPolicy.of("github")
        assertTrue(github.selfUpdate)
        assertTrue(github.directPayments)

        val play = DistributionPolicy.of("play")
        assertFalse(play.selfUpdate)
        assertFalse(play.directPayments)
    }

    @Test
    fun `an unknown channel gets the restrictive Play rules`() {
        val unknown = DistributionPolicy.of("fdroid")
        assertFalse(unknown.selfUpdate)
        assertFalse(unknown.directPayments)
    }

    @Test
    fun `only plain https checkout pages are opened`() {
        assertTrue(CheckoutUrlPolicy.isSafe("https://pay.payos.vn/web/abc123"))
        assertFalse(CheckoutUrlPolicy.isSafe("http://pay.payos.vn/web/abc"))
        assertFalse(CheckoutUrlPolicy.isSafe("intent://scan/#Intent;scheme=zxing;end"))
        assertFalse(CheckoutUrlPolicy.isSafe("javascript:alert(1)"))
        assertFalse(CheckoutUrlPolicy.isSafe("https://user:pw@evil.example/"))
        assertFalse(CheckoutUrlPolicy.isSafe("not a url"))
    }

    @Test
    fun `prices read the Vietnamese way`() {
        assertEquals("29.000 ₫", formatVnd(29000))
        assertEquals("1.990.000 ₫", formatVnd(1_990_000))
    }
}
