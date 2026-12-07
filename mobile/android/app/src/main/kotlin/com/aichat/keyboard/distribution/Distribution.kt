/*
 * Copyright (C) 2026 AIChat
 */

package com.aichat.keyboard.distribution

import dev.patrickgold.florisboard.BuildConfig

/**
 * What this build may do, by where it is distributed (Gradle property `aichat.distribution`, see app/build.gradle.kts).
 * Google Play forbids self-updates outside Play and payments for digital goods outside Play Billing, so the Play
 * build has neither; the GitHub build has both. Pure rules in [DistributionPolicy] are unit-tested.
 */
object Distribution {
    val policy: DistributionPolicy = DistributionPolicy.of(BuildConfig.AICHAT_DISTRIBUTION)
}

data class DistributionPolicy(
    val channel: String,
    /** In-app updates from GitHub Releases (com.aichat.keyboard.update). */
    val selfUpdate: Boolean,
    /** Opening the web portal for wallet top-ups. */
    val directPayments: Boolean,
) {
    val walletTopUpUrl: String?
        get() = if (directPayments) "https://chippi.dainn.online/billing" else null

    companion object {
        const val GITHUB = "github"
        const val PLAY = "play"

        /** Unknown values get the most restrictive (Play) rules. */
        fun of(channel: String): DistributionPolicy = when (channel) {
            GITHUB -> DistributionPolicy(GITHUB, selfUpdate = true, directPayments = true)
            else -> DistributionPolicy(channel, selfUpdate = false, directPayments = false)
        }
    }
}
