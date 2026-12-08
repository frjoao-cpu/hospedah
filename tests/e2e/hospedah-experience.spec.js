// @ts-check
const { test, expect } = require('@playwright/test');

test('integra a galeria completa ao painel HOSPEDAH Experience', async ({ page }) => {
  await page.goto('/');
  const experience = page.locator('#hospedah-experience');
  const gallery = experience.locator('#galeria');

  await expect(experience.getByRole('heading', { name: 'Descubra sua próxima experiência.' })).toBeVisible();
  await expect(experience.getByText('Explore destinos e hospedagens selecionados para você.')).toBeVisible();
  await expect(experience.getByRole('searchbox')).toHaveAttribute('placeholder', 'Busque por resort ou destino');
  await expect(page.locator('body > #galeria')).toHaveCount(0);
  await expect(gallery.locator('.tab')).toHaveCount(8);
  await expect(gallery.locator('.gallery-block')).toHaveCount(8);
  const photoCount = await gallery.locator('.gallery img').count();
  expect(photoCount).toBeGreaterThan(0);
  await expect(experience.locator('#hx-gallery-status')).toBeEmpty();

  for (const [tabId, blockId, resortName] of [
    ['tab_hotbeach', 'hotbeach', 'Hot Beach Suites'],
    ['tab_saopedro', 'saopedro', 'São Pedro Thermas'],
    ['tab_olimpia', 'olimpia', 'Olimpia Park Resort'],
    ['tab_solar', 'solar', 'Solar das Águas'],
    ['tab_wyndham', 'wyndham', 'Wyndham Royal Resort'],
    ['tab_juquehy', 'juquehy', 'Praia de Juquehy'],
    ['tab_ipioca', 'ipioca', 'Ipioca Beach Resort'],
    ['tab_portoi2', 'portoi2', 'Porto 2 Life']
  ]) {
    await gallery.locator(`#${tabId}`).click();
    await expect(gallery.locator(`#${blockId}`)).toHaveClass(/active/);
    await expect(gallery.locator(`#${blockId} .resort-title`)).toHaveText(resortName);
  }
});

test('busca inteligente encontra resorts e fotos sem diferenciar acentos', async ({ page }) => {
  await page.goto('/');
  const experience = page.locator('#hospedah-experience');
  const search = experience.getByRole('searchbox', { name: /buscar resort/i });
  const tabs = experience.locator('#galeria .tab:visible');

  await search.fill('sao pedro');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toHaveText('São Pedro');
  await expect(experience.locator('#galeria #saopedro')).toHaveClass(/active/);
  await expect(experience.locator('#hx-gallery-status')).toContainText('1 empreendimento encontrado');

  await search.fill('maceio');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toHaveText('Ipioca Beach');
  await expect(experience.locator('#galeria #ipioca')).toHaveClass(/active/);

  await search.fill('praia');
  await expect(tabs).toHaveCount(3);
  await expect(experience.locator('#hx-gallery-status')).toContainText('fotos');
});

test('busca vazia tem estado explicativo e a galeria pode ser restaurada', async ({ page }) => {
  await page.goto('/');
  const experience = page.locator('#hospedah-experience');
  const search = experience.getByRole('searchbox', { name: /buscar resort/i });

  await search.fill('destino inexistente');
  await expect(experience.locator('#hx-no-results')).toBeVisible();
  await expect(experience.locator('#galeria')).toBeHidden();

  await search.fill('');
  await expect(experience.locator('#hx-no-results')).toBeHidden();
  await expect(experience.locator('#hx-gallery-status')).toBeEmpty();
  await expect(experience.locator('#galeria .tab')).toHaveCount(8);
  await expect(experience.locator('#galeria #hotbeach')).toHaveClass(/active/);
});

test('fotos abrem no lightbox e São Pedro mantém seus vídeos cadastrados', async ({ page }) => {
  await page.goto('/');
  const experience = page.locator('#hospedah-experience');
  const gallery = experience.locator('#galeria');

  await gallery.locator('#tab_saopedro').click();
  await gallery.locator('#sp-tab-videos').click();
  await expect(gallery.locator('#sp-videos-panel')).toHaveClass(/active/);
  await expect(gallery.locator('#sp-videos-panel .sp-video-card')).toHaveCount(3);
  await expect(gallery.locator('#sp-videos-panel .sp-video-card').first()).toBeVisible();

  await gallery.locator('#sp-tab-fotos').click();
  await gallery.locator('#sp-fotos-panel .gallery img').first().click();
  await expect(page.locator('#lightbox')).toHaveClass(/open/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#lightbox')).not.toHaveClass(/open/);
});
