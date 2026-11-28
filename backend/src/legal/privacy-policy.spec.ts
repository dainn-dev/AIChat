import { PRIVACY_POLICY, renderPrivacyPolicy } from './privacy-policy';

describe('privacy policy', () => {
  it('has the same sections in Vietnamese and English', () => {
    expect(PRIVACY_POLICY.vi.sections).toHaveLength(
      PRIVACY_POLICY.en.sections.length,
    );
  });

  it('renders escaped HTML with a link to the other language', () => {
    const vi = renderPrivacyPolicy('vi');
    expect(vi).toContain('<html lang="vi">');
    expect(vi).toContain('href="?lang=en"');
    expect(vi).toContain('OpenAI');
    expect(renderPrivacyPolicy('en')).toContain('Anonymous reports');
    expect(vi).not.toMatch(/<script/i);
  });
});

describe('delete-account page', () => {
  it('explains the in-app and email routes in both languages', async () => {
    const { renderDeleteAccountPage } = await import('./privacy-policy');
    expect(renderDeleteAccountPage('vi')).toContain('Xoá tài khoản');
    expect(renderDeleteAccountPage('en')).toContain('Delete account');
  });
});
