import { expect, test } from '@playwright/test';

// Legacy markdown note → opened in the rich text editor → formatted, linked, image added → saved as HTML,
// with private-storage images kept as storage markers rather than expiring signed URLs.
test('rich text editor converts legacy markdown and saves HTML', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.startsWith('mobile'), 'desktop editor flow');

  const user = { id: '11111111-1111-4111-8111-111111111111', email: 'editor@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const token = [Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' })).toString('base64url'), 'signature'].join('.');
  const note = {
    id: 'e2e-note', group_id: 'e2e-group', title: '기존 메모', content: '**굵은 기존 글**\n\n- 항목\n\n<img src="memorybook-storage:e2e/old.png">',
    date_string: '2026-11-27', is_favorite: false, is_deleted: false, images: [], checklist: [],
    created_at: '2026-11-27T00:00:00.000Z', updated_at: '2026-11-27T00:00:00.000Z',
  };
  const savedContents: string[] = [];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  await page.route('**/storage/v1/**', (route) => {
    const url = new URL(route.request().url());
    const sign = url.pathname.match(/\/object\/sign\/memorybook-files\/(.+)$/);
    if (sign && route.request().method() === 'POST') return route.fulfill({ json: { signedURL: `/object/sign/memorybook-files/${sign[1]}?token=t` } });
    if (sign) return route.fulfill({ body: png, contentType: 'image/png' });
    const upload = url.pathname.match(/\/object\/memorybook-files\/(.+)$/);
    return route.fulfill({ json: { Key: `memorybook-files/${upload?.[1]}`, Id: 'e2e' } });
  });
  page.on('dialog', (dialog) => dialog.accept('example.com/docs'));
  await page.addInitScript(() => sessionStorage.setItem('memory_splash_shown', '1'));
  await page.route('**/auth/v1/**', (route) => route.fulfill({ json: route.request().url().includes('/token') ? { access_token: token, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, user } : user }));
  await page.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    const table = new URL(request.url()).pathname.split('/').pop();
    const single = request.headers().accept?.includes('vnd.pgrst.object');
    let data: any = [];
    if (table === 'users') data = [{ dark_mode: false, profile_image: '', notification_settings: {} }];
    if (table === 'groups') data = [{ id: 'e2e-group', name: '개인', icon: '', position: 0 }];
    if (table === 'notes') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        const row = Array.isArray(body) ? body[0] : body;
        savedContents.push(row.content);
        data = [row];
      } else data = [note];
    }
    await route.fulfill({ json: single ? data[0] : data });
  });

  await page.goto('/');
  await page.getByLabel('이메일', { exact: true }).fill(user.email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: '통합 계정으로 시작', exact: true }).click();
  await page.getByRole('button', { name: '모든 메모' }).filter({ visible: true }).click();
  await page.getByText('기존 메모').filter({ visible: true }).first().click();
  await page.getByRole('button', { name: '선택한 메모 수정' }).click();

  const body = page.getByLabel('메모 내용').filter({ visible: true });
  const tool = (name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true });
  await expect(body.locator('strong')).toHaveText('굵은 기존 글');
  await expect(body.locator('ul li')).toHaveText('항목');
  await expect(body.locator('img')).toHaveAttribute('src', /\/object\/sign\/memorybook-files\/e2e\/old\.png\?token=t$/);

  await body.locator('ul li').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await tool('굵게').click();
  await page.keyboard.type('새 굵은 글');
  await expect(tool('굵게')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await tool('굵게').click();
  await tool('체크박스').click();
  await page.keyboard.type('할 일');
  await page.keyboard.press('Enter');
  await tool('체크박스').click();

  await tool('링크').click();
  await expect(body.locator('a[href="https://example.com/docs"]')).toHaveText('https://example.com/docs');

  const chooser = page.waitForEvent('filechooser');
  await tool('이미지').click();
  await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(body.locator('img')).toHaveCount(2);

  // Clipboard image paste (e.g. a screenshot) uploads like the file picker. Move off the
  // just-inserted (selected) image first, or the paste would replace it.
  await page.keyboard.press('ArrowRight');
  await body.evaluate((element, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, png.toString('base64'));
  await expect(body.locator('img')).toHaveCount(3);

  await page.screenshot({ path: testInfo.outputPath('editor.png') });
  await tool('저장').click();
  await expect.poll(() => savedContents.at(-1)).toContain('<strong>새 굵은 글</strong>');
  const saved = savedContents.at(-1)!;
  expect(saved).toContain('<strong>굵은 기존 글</strong>');
  expect(saved).toMatch(/data-type="taskList".*<p>할 일<\/p>/);
  expect(saved).toContain('href="https://example.com/docs"');
  expect(saved).toContain('src="memorybook-storage:e2e/old.png"');
  expect(saved.match(/src="memorybook-storage:[^"]*memo\/images\/[^"]*"/g)).toHaveLength(2);
  expect(saved).not.toContain('token=t');
});
