/** DBoard Android keyboard download, set by deployment (`ANDROID_APK_URL`, `ANDROID_RELEASES_URL`). */
export interface AndroidRelease {
  apkUrl: string;
  releasesUrl?: string;
}

/**
 * The configured DBoard APK link, or null to hide the download section.
 *
 * GitHub Releases on this repository require authentication (the repo is private), so a direct
 * `githubusercontent.com`/API link only works for a signed-in GitHub session, not for a visitor's
 * browser. Point `ANDROID_APK_URL` at a public mirror (e.g. the portal's own `/static` host, or a
 * public release once the repo or a release is made public) instead of guessing one here.
 */
export function getAndroidRelease(): AndroidRelease | null {
  const apkUrl = process.env.ANDROID_APK_URL;
  if (!apkUrl) return null;
  return { apkUrl, releasesUrl: process.env.ANDROID_RELEASES_URL || undefined };
}
