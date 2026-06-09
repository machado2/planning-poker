'use strict';

// Roteiro visual: simula dois usuários e captura screenshots das telas
// principais. Uso: node test/screenshots.js [urlBase] [dirSaida]
const { chromium } = require('playwright-core');

const BASE = process.argv[2] || 'http://localhost:3344';
const OUT = process.argv[3] || '/tmp/pp-shots';

(async () => {
  const fs = require('node:fs');
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: true,
  });
  const ctxAna = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctxBob = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ana = await ctxAna.newPage();
  const bob = await ctxBob.newPage();

  ana.on('pageerror', (e) => console.error('ERRO JS (ana):', e.message));
  bob.on('pageerror', (e) => console.error('ERRO JS (bob):', e.message));
  ana.on('console', (m) => m.type() === 'error' && console.error('console.error (ana):', m.text()));

  // 1. Tela inicial
  await ana.goto(BASE);
  await ana.waitForSelector('#screen-home:not([hidden])');
  await ana.screenshot({ path: `${OUT}/01-home.png` });

  // 2. Ana cria a sala
  await ana.fill('#inp-name', 'Ana');
  await ana.click('#btn-create');
  await ana.waitForSelector('#screen-room:not([hidden])');
  await ana.waitForTimeout(400);
  await ana.screenshot({ path: `${OUT}/02-sala-vazia.png` });

  const code = (await ana.url()).match(/\/(\d+)$/)[1];
  console.log('Sala criada:', code);

  // 3. Bob entra pelo link direto
  await bob.goto(`${BASE}/${code}`);
  await bob.waitForSelector('#screen-home:not([hidden])');
  await bob.fill('#inp-name', 'Bob');
  await bob.click('#btn-join');
  await bob.waitForSelector('#screen-room:not([hidden])');
  await bob.waitForTimeout(300);

  // 4. Ana define o tópico e vota; Bob vê o status sem ver o valor
  await ana.fill('#inp-topic', 'História: login com SSO');
  await ana.click('.card[data-v="5"]');
  await bob.waitForSelector('.slot.voted');
  await bob.waitForTimeout(400);
  await bob.screenshot({ path: `${OUT}/03-votando.png` });

  // 5. Bob vota -> revelação automática + estatísticas
  await bob.click('.card[data-v="8"]');
  await ana.waitForSelector('.stats', { timeout: 5000 });
  await ana.waitForTimeout(900);
  await ana.screenshot({ path: `${OUT}/04-revelado.png` });

  // 6. Nova rodada, votos iguais -> consenso + confete
  await ana.click('#table-content button.btn');
  await ana.waitForSelector('.card[data-v="5"]:not(.muted)');
  await ana.click('.card[data-v="5"]');
  await bob.waitForSelector('.card[data-v="5"]:not(.muted)');
  await bob.click('.card[data-v="5"]');
  await ana.waitForSelector('.consensus', { timeout: 5000 });
  await ana.waitForTimeout(1100);
  await ana.screenshot({ path: `${OUT}/05-consenso.png` });

  // 7. Painel lateral (configurações, participantes, histórico)
  await ana.click('#btn-panel');
  await ana.waitForTimeout(400);
  await ana.screenshot({ path: `${OUT}/06-painel.png` });
  await ana.click('#btn-panel-close');

  // 8. Tema escuro
  await ana.click('#btn-theme');
  await ana.waitForTimeout(250);
  await ana.screenshot({ path: `${OUT}/07-dark.png` });

  // 9. Mobile
  const ctxMob = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mob = await ctxMob.newPage();
  mob.on('pageerror', (e) => console.error('ERRO JS (mobile):', e.message));
  await mob.goto(`${BASE}/${code}`);
  await mob.waitForSelector('#screen-home:not([hidden])');
  await mob.fill('#inp-name', 'Carla');
  await mob.click('#btn-join');
  await mob.waitForSelector('#screen-room:not([hidden])');
  await mob.waitForTimeout(500);
  await mob.screenshot({ path: `${OUT}/08-mobile.png` });

  await browser.close();
  console.log('Screenshots salvos em', OUT);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
