import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { makePdf } from '../tests/helpers/pdf.ts'

const pdf = (name: string, account = '0034', usage = '100') => ({
  name, mimeType: 'application/pdf',
  buffer: Buffer.from(makePdf([
    'Suministro N° ' + account, 'Factura B N° 001-001234',
    'FECHA DE EMISION: 01/02/2026', 'PERIODO 1/2026', 'CANT. DIAS 60',
    'Consumo Total: ' + usage + ' kWh', 'Cuota de servicio: $***100,00',
    'Primeros 100 kWh x $2,00 = $200,00', 'Importe Básico: $***300,00',
    'IVA 21% $***63,00', 'SUBTOTAL $***300,00', 'TOTAL $***363,00',
  ].join('\n'))),
})

async function fits(page: Page) {
  const issues = await page.evaluate(async () => {
    await document.fonts.ready
    const problems: string[] = []
    for (const el of document.querySelectorAll('html, dialog[open], .toolbar, .ipc, .panel, .invoices li')) {
      if (el.scrollWidth > el.clientWidth + 1) problems.push(el.className || el.tagName)
    }
    for (const plot of document.querySelectorAll('.plot')) {
      const labels = [...plot.querySelectorAll('small')].filter(el => el.offsetWidth)
      labels.forEach((el, i) => {
        if (i && el.getBoundingClientRect().left < labels[i-1]!.getBoundingClientRect().right + 2) {
          problems.push('Etiquetas superpuestas en ' + plot.closest('.trend')?.querySelector('h2')?.textContent)
        }
      })
    }
    return problems
  })
  expect(issues).toEqual([])
}

test.beforeEach(async ({page}) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Ver ejemplo' })).toBeVisible()
  await fits(page)
})

test('mantiene legibles los controles, gráficos y diálogos con poco espacio', async ({page, isMobile}) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 568 } : { width: 891, height: 740 })
  await fits(page)
  await page.getByRole('button', {name: 'Ver ejemplo'}).click()
  const toggle = page.getByLabel('Ajustar por IPC')
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveCSS('width', isMobile ? '32px' : '38px')
  await toggle.check()
  await fits(page)
  await page.getByRole('button', {name: 'Costos', exact: true}).click()
  await expect(page.locator('.plot')).toHaveCount(5)
  await fits(page)
  await page.getByRole('button', {name: 'Facturas', exact: true}).click()
  await page.getByRole('button', {name: 'Editar EPE-2026-4.pdf'}).click()
  await expect(page.locator('.tier-fields').first()).toBeVisible()
  await fits(page)
  await page.getByRole('button', {name: 'Cancelar'}).click()
  const name = 'factura-' + '9'.repeat(90) + '.pdf'
  await page.locator('input[type=file]').setInputFiles(pdf(name))
  await expect(page.locator('.big-money')).toContainText('363,00')
  await page.getByRole('button', {name: 'Facturas', exact: true}).click()
  await fits(page)
  await page.getByRole('button', {name: 'Eliminar ' + name}).click()
  await expect(page.getByRole('dialog')).toContainText(name)
  await fits(page)
})

test('el ejemplo compara bimestres, ajusta por IPC y exporta el rango elegido', async ({page}) => {
  await page.getByRole('button', {name: 'Ver ejemplo'}).click()
  await expect(page.locator('.caption')).toContainText('16 facturas')
  await expect(page.locator('.big-money')).toContainText('83.381,81')
  await page.getByRole('button', {name:'Año anterior'}).click()
  await expect(page.locator('.delta')).toContainText('4° bim. 2025')
  await page.getByRole('button', {name:/funciona el ajuste/}).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Ajustar por IPC').check()
  await expect(page.locator('.big-money')).not.toContainText('83.381,81')
  await expect(page.locator('.metrics')).toContainText('371 kWh')
  await page.getByLabel('Desde fecha de emisión').selectOption('2026-04-18')
  await expect(page.locator('.caption')).toContainText('3 facturas')
  await fits(page)
  for (const ext of ['csv','xlsx']) {
    await page.getByRole('button', { name:'Exportar' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name:ext === 'csv' ? 'CSV' : /Excel/ }).click()
    expect((await download).suggestedFilename()).toMatch(new RegExp('IPC-.*\\.' + ext + '$'))
  }
  await page.getByRole('button', {name:'Consumo', exact:true}).click()
  await page.getByRole('button', {name:'Ver tabla de Consumo por bimestre'}).click()
  await expect(page.locator('.trend tbody tr')).toHaveCount(3)
  await fits(page)
  await page.getByRole('button', {name:'Costos', exact:true}).click()
  const input = page.getByRole('spinbutton', { name:'Consumo (kWh)' })
  await input.fill('300')
  await expect(page.locator('.sim-result')).toContainText('300 kWh')
  await input.fill('372')
  await expect(page.getByRole('status')).toContainText('hasta 371 kWh')
  await fits(page)
})

test('lee PDF sin enviarlo, omite duplicados, separa suministros y recalcula al quitar', async ({page}) => {
  const outbound: string[] = []
  page.on('request', request => {
    if (request.method() !== 'GET' || !request.url().startsWith(new URL(page.url()).origin)) outbound.push(request.url())
  })
  await page.locator('input[type=file]').setInputFiles([
    pdf('factura.pdf'), pdf('copia.pdf'), pdf('otra.pdf', '2002'),
  ])
  await expect(page.getByText('Factura duplicada omitida · copia.pdf')).toBeVisible()
  await expect(page.locator('.caption')).toContainText('1 factura')
  await expect(page.locator('.big-money')).toContainText('363,00')
  await page.getByLabel('Suministro', {exact:true}).selectOption('2002')
  await page.getByRole('button', {name:'Facturas', exact:true}).click()
  await expect(page.locator('.invoices .verified')).toHaveCount(2)
  await fits(page)
  await page.getByRole('button', {name:'Editar otra.pdf'}).click()
  await page.getByLabel('Consumo (kWh)').clear()
  await page.getByRole('button', {name:'Guardar factura'}).click()
  await expect(page.locator('.invoices .review')).toHaveCount(1)
  await page.getByRole('button', {name:'Eliminar otra.pdf'}).click()
  await page.getByRole('dialog').getByRole('button', {name:'Eliminar'}).click()
  await expect(page.locator('.invoices > li')).toHaveCount(1)
  await page.getByRole('button', {name:'Resumen', exact:true}).click()
  await expect(page.getByLabel('Suministro', {exact:true})).toHaveValue('0034')
  expect(outbound).toEqual([])
})

test('verifica bonificaciones y tarifas efectivas sin perder los valores impresos al editar', async ({page}) => {
  const buffer = Buffer.from(makePdf([
    'FECHA DE EMISION: 01/02/2026', 'PERIODO 1/2026', 'CANT. DIAS 60',
    'Consumo Total: (*) 200 kWh', '(*) Consumo facturado según promedio anual',
    'Cuota de servicio: $100,00', 'Primeros 100 kWh (2,50 $/kWh)\t$200,00',
    'Segundos 100 kWh (3,50 $/kWh)\t$300,00',
    'Bonificación por Demanda no Abastecida\t(*******10,00)',
    'Importe Básico: $590,00', 'IVA 21% $123,90', 'TOTAL $713,90',
  ].join('\n')))
  await page.locator('input[type=file]').setInputFiles({name: 'ajuste.pdf', mimeType: 'application/pdf', buffer})
  await page.getByRole('button', {name:'Facturas', exact:true}).click()
  await expect(page.locator('.invoices .verified')).toHaveCount(1)
  await expect(page.locator('.invoices')).toContainText('Consumo estimado por EPE')
  await page.locator('.invoices summary').click()
  await expect(page.locator('.invoices details')).toContainText('Impresa $ 2,5/kWh · Efectiva $ 2/kWh')
  await fits(page)
  await page.getByRole('button', {name:'Editar ajuste.pdf'}).click()
  await expect(page.locator('input[name="discountAmount-0"]')).toHaveValue('-10,00')
  await expect(page.locator('input[name="rate-0"]')).toHaveValue('2,5')
  await fits(page)
  await page.getByRole('button', {name:'Guardar factura'}).click()
  await page.getByRole('button', {name:'Costos', exact:true}).click()
  await expect(page.locator('.sim-result')).toContainText('713,90')
  await page.getByRole('spinbutton', {name:'Consumo (kWh)'}).fill('150')
  await expect(page.locator('.sim-result')).toContainText('532,40')
  await page.locator('.simulator summary').click()
  await expect(page.locator('.simulator')).toContainText('Bonificación por Demanda no Abastecida')
  await fits(page)
})

test('el historial es opcional, se puede borrar y funciona sin conexión', async ({page, context}) => {
  await page.locator('input[type=file]').setInputFiles(pdf('privado.pdf'))
  await expect(page.locator('.big-money')).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, {once:true}))
    }
  })
  await page.reload()
  await expect(page.getByRole('button', {name:'Ver ejemplo'})).toBeVisible()
  await page.getByRole('button', {name:/Historial local/}).click()
  await page.getByRole('button', {name:'Activar historial'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('button', {name:'Ver ejemplo'})).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(pdf('privado.pdf'))
  await expect(page.locator('.big-money')).toContainText('363,00')
  await expect(page.getByRole('button', {name:/Historial local/})).toBeEnabled()
  await page.reload()
  await expect(page.locator('.caption')).toContainText('1 factura')
  await page.getByRole('button', {name:'Facturas', exact:true}).click()
  await expect(page.locator('.invoices')).not.toContainText('privado.pdf')
  await page.getByRole('button', {name:/Historial local/}).click()
  await page.getByRole('button', {name:'Desactivar y borrar historial'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', {name:'Ver ejemplo'})).toBeVisible()
})

test('una carga manual durante el ejemplo inicia un historial real independiente', async ({page}) => {
  await page.getByRole('button', {name:'Ver ejemplo'}).click()
  await page.getByRole('button', {name:'Facturas', exact:true}).click()
  await page.getByRole('button', {name:'Cargar a mano'}).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Fecha de emisión').fill('2020-08-10')
  await form.getByLabel('Total ($)').fill('10.000,33')
  await form.getByRole('button', {name:'Guardar factura'}).click()
  await expect(page.locator('.big-money')).toContainText('10.000,33')
  await expect(page.locator('.demo-banner')).toHaveCount(0)
  await expect(page.getByLabel('Ajustar por IPC')).toBeDisabled()
  await expect(page.locator('.caption')).toContainText('1 factura')
})
