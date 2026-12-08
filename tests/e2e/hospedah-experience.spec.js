// @ts-check
const { test, expect } = require('@playwright/test');

test('exibe os empreendimentos e abre a galeria de cada um', async ({ page }) => {
  await page.goto('/');
  const section = page.locator('#hospedah-experience');
  const modal = section.getByRole('dialog');
  await expect(section.getByRole('heading', { name: 'Destinos que encantam.' })).toBeVisible();
  await expect(section.locator('.hx-card')).toHaveCount(4);
  for (const [id, name, city, source, count] of [
    ['hotbeach', 'Hot Beach Suites', 'Olímpia • SP', '#hotbeach .gallery img', 10],
    ['saopedro', 'São Pedro Thermas', 'São Pedro • SP', '#sp-fotos-panel .gallery img', 10],
    ['ipioca', 'Ipioca Beach Resort', 'Maceió • AL', '#ipioca .gallery img', 11],
    ['porto2life', 'Porto 2 Life', 'Porto de Galinhas • PE', '#portoi2 .gallery img', 12]
  ]) {
    const button = section.locator(`[data-hx-resort="${id}"]`);
    await button.click();
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading')).toHaveText(name);
    await expect(modal).toContainText(city);
    const images = modal.locator('.hx-gallery img');
    await expect(images).toHaveCount(count);
    expect(await images.evaluateAll(nodes => nodes.map(node => [node.getAttribute('src'), node.getAttribute('alt')])))
      .toEqual(await page.locator(source).evaluateAll(nodes => nodes.map(node => [node.getAttribute('src'), node.getAttribute('alt')])));
    await page.keyboard.press('Tab');
    await expect(modal.getByRole('button', { name: 'Fechar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(button).toBeFocused();
  }
});

test('navegação abre conteúdo e direciona aos painéis correspondentes', async ({ page }) => {
  await page.goto('/');
  const section = page.locator('#hospedah-experience');
  const modal = section.getByRole('dialog');
  await section.locator('.hx-navigation [data-hx-action="tour"]').click();
  await expect(modal).toContainText('O tour 360° de Hot Beach Suites ainda não foi cadastrado.');
  await modal.getByRole('button', { name: 'Fechar' }).click();
  await section.locator('.hx-navigation [data-hx-action="video"]').click();
  await expect(modal).toContainText('Os vídeos dos empreendimentos serão disponibilizados');
  await modal.getByRole('button', { name: 'Fechar' }).click();
  await section.locator('.hx-navigation [data-hx-action="gallery"]').click();
  await expect(modal.getByRole('heading')).toHaveText('Hot Beach Suites');
  await modal.getByRole('button', { name: 'Fechar' }).click();
  for (const [action, target] of [['insights', '#hx-properties'], ['map', '#hx-destinations']]) {
    await section.locator(`[data-hx-action="${action}"]`).click();
    await expect(section.locator(target)).toBeInViewport();
  }
});
