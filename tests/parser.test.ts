import assert from 'node:assert/strict'
import test from 'node:test'
import { parseBill, parseMoney, validateBill } from '../src/parser.ts'

const printed = `EMPRESA PROVINCIAL DE LA ENERGÍA
NOMBRE APELLIDO
Dirección: CALLE FICTICIA 123
Suministro N° 0012-3456
Factura B Nº: 0001 - 00000022
FECHA DE EMISIÓN: 29/02/2024  PERÍODO 01/2024
CANT. DÍAS 60
Consumo Total: 1.002 kWh
Cuota de servicio: $***100,00
Primeros 1.000 KWh ( 1,500000 $/kWh) $***1.500,00
Últimos 2 KWh ( 2,555 $/kWh) $***5,11
Importe Básico: $***1.605,11
Ley N°6604-FER 1,50% $***24,08
Ord. Mun. N.° 1592/62: $***10,00
Ord. Mun. N° 1618/62 $***20,00
Ley N.° 7797 $***16,05
C.A.P. $***5,00
Energías Renovables $***4,00
IVA 27,00 % $***433,38
SUBTOTAL $***2.100,00
TOTAL $***2.117,62`

const alternate = `Nro. de Cliente: 00001234
FECHA DE EMISION: 3/4/2025
R 000 1 2 3 4 02/25
Días: 61 CONSUMO DE ENERGÍA 250 kWh
Cuota Servicio $50,00
Primeros 100 kWh x $1,25 = $125,00
Segundos 100 kWh x $1,50 = $150,00
Terceros 50 kWh x $2 = $100,00
IMPORTE BASICO $425,00
I.V.A. 21% $89,25
TOTAL A PAGAR: $514,25`

const read = (text: string) => parseBill(text, 'prueba.pdf', 'prueba')

test('convierte ARS en centavos exactos y rechaza números ambiguos o incompletos', () => {
  assert.equal(parseMoney(' $ *** 1.234.567,89 '), 123456789)
  assert.equal(parseMoney('1.234'), 123400)
  assert.equal(parseMoney('$ 0,1'), 10)
  assert.equal(parseMoney('-$ 0,29'), -29)
  assert.equal(parseMoney('$***-105,42'), -10542)
  assert.equal(parseMoney('(*******48,25)'), -4825)
  assert.equal(parseMoney('( $***1.250,10 )'), -125010)
  assert.equal(parseMoney('0'), 0)
  for (const value of ['', '$***', '12.34,00', '1,234', '1,2,3', '45x', '9'.repeat(18), '(5,03', '(-5,03)', '(+5)']) {
    assert.equal(parseMoney(value), null, value)
  }
})

test('lee el formato con asteriscos, conserva la tarifa y excluye datos personales', () => {
  const bill = read(printed)
  assert.deepEqual(bill, {
    id: 'prueba', filename: 'prueba.pdf', account: '0012-3456', invoice: '0001-00000022',
    issued: '2024-02-29', period: '2024-1', days: 60, kwh: 1002, estimatedByEpe: false,
    fixed: 10000, base: 160511, total: 211762,
    tiers: [
      { name: 'Primeros', kwh: 1000, rate: 1.5, rateDecimals: 6, amount: 150000 },
      { name: 'Últimos', kwh: 2, rate: 2.555, rateDecimals: 3, amount: 511 },
    ],
    taxes: {
      'Ley 6604-FER': 2408, 'Ord. Mun. 1592/62': 1000, 'Ord. Mun. 1618/62': 2000,
      'Ley 7797': 1605, 'C.A.P.': 500, 'Energías Renovables': 400, 'IVA 27%': 43338,
    },
    discounts: {}, notes: [],
  })
  assert.deepEqual(validateBill(bill), { status: 'verified', issues: [] })
})

test('lee el formato con multiplicación y período en la fila R', () => {
  const bill = read(alternate)
  assert.equal(bill.account, '00001234')
  assert.equal(bill.issued, '2025-04-03')
  assert.equal(bill.period, '2025-2')
  assert.equal(bill.days, 61)
  assert.equal(bill.kwh, 250)
  assert.equal(bill.total, 51425)
  assert.deepEqual(bill.taxes, { 'IVA 21%': 8925 })
  assert.deepEqual(bill.tiers.map(t => t.name), ['Primeros', 'Segundos', 'Terceros'])
  assert.equal(validateBill(bill).status, 'verified')
})

test('no confunde subtotal, consumo ni importes de impuestos con el total', () => {
  const partial = read(printed.split('\nTOTAL $')[0]!)
  assert.equal(partial.total, null)
  assert.equal(partial.kwh, 1002)
  assert.equal(validateBill(partial).status, 'invalid')
  assert.equal(validateBill({ ...partial, total: 211762, edited: true }).status, 'verified')
  assert.equal(read('SUB TOTAL $***200,00').total, null)
  assert.equal(read('Importe Total:\n$**2.000,01').total, 200001)
})

test('distingue cero, datos ausentes y una lectura de tramos incompleta', () => {
  const bill = read('FECHA DE EMISION: 1/1/2026\nTOTAL A PAGAR $0,00\nConsumo total: 0 kWh')
  assert.equal(bill.total, 0)
  assert.equal(bill.kwh, 0)
  assert.equal(bill.days, null)
  assert.equal(bill.base, null)
  assert.equal(bill.fixed, null)
  assert.equal(validateBill(bill).status, 'review')
  const noConsumption = printed.replace('Consumo Total: 1.002 kWh', '')
  const inferred = read(noConsumption)
  assert.equal(inferred.kwh, 1002)
  assert.equal(validateBill(inferred).status, 'review')
  assert.equal(read(noConsumption.replace('Últimos', 'ilegible')).kwh, null)
  assert.equal(read(printed.replace('1.002 kWh', '0 kWh')).kwh, 0)
  assert.equal(read('CONSUMO PARCIAL 123 kWh').kwh, null)
})

test('valida la fecha de calendario, el bimestre y los días', () => {
  const badDate = read(printed.replace('2024', '2023'))
  assert.equal(badDate.issued, '')
  assert.equal(validateBill(badDate).status, 'invalid')
  const badPeriod = read(printed.replace('01/2024', '07/2024').replace('DÍAS 60', 'DÍAS 0'))
  assert.equal(badPeriod.period, '')
  assert.equal(validateBill(badPeriod).status, 'review')
  assert.equal(validateBill(read('')).status, 'invalid')
})

test('la estimación de la EPE no altera la verificación de la factura', () => {
  const bill = read(printed.replace('Consumo Total: 1.002', 'Consumo Total: (*) 1.002')
    + '\n(*)Consumo Estimado por Imposibilidad de Lectura del Medidor')
  assert.equal(bill.kwh, 1002)
  assert.equal(bill.estimatedByEpe, true)
  assert.deepEqual(validateBill(bill), { status: 'verified', issues: [] })
  assert.equal(validateBill({ ...bill, kwh: 1003 }).status, 'review')
  assert.equal(validateBill({ ...bill, total: null }).status, 'invalid')
  const unmarked = read('Consumo Total: (*) 230 kWh')
  assert.equal(unmarked.kwh, 230)
  assert.equal(unmarked.estimatedByEpe, false)
  assert.equal(read('(*) Consumo facturado según\npromedio anual').estimatedByEpe, true)
  assert.equal(read('Consumo facturado segun promedio anual').estimatedByEpe, true)
  assert.equal(read('Consumo Total: (*) 20 kWh\nPromedio anual').estimatedByEpe, false)
})

test('descuenta la bonificación del básico incluso al inferir el consumo', () => {
  const source = alternate.replace('IMPORTE BASICO $425,00',
    'Bonificación por Demanda no Abastecida (*******12,50)\nIMPORTE BASICO $412,50').replace('514,25', '501,75')
  const bill = read(source)
  assert.deepEqual(bill.discounts, { 'Bonificación por Demanda no Abastecida': -1250 })
  assert.equal(bill.fixed, 5000)
  assert.deepEqual(bill.taxes, { 'IVA 21%': 8925 })
  assert.equal(validateBill(bill).status, 'verified')
  assert.equal(read(source.replace('CONSUMO DE ENERGÍA 250 kWh', '')).kwh, 250)
  assert.equal(validateBill(read(source.replace('12,50)', '12,52)'))).status, 'review')
  assert.equal(validateBill(read(source.replace('(*******12,50)', ''))).status, 'review')
})

test('informa diferencias uniformes entre tarifas solo si cierran consumo, básico y total', () => {
  for (const rates of [['2,50','3','4'], ['1,75','2','2,50']]) {
    const source = alternate.replace('x $1,25', 'x $' + rates[0])
      .replace('x $1,50', 'x $' + rates[1]).replace('x $2 = $100', 'x $' + rates[2] + ' = $100')
    const bill = read(source)
    assert.deepEqual(validateBill(bill), { status: 'verified', issues: [], usesEffectiveRates: true })
    assert.equal(bill.tiers[0]!.rate, Number(rates[0]!.replace(',', '.')))
    for (const change of [{ total: 51430 }, { kwh: 245 }, { fixed: 5100 }, { notes: ['Datos incompletos'] }]) {
      const check = validateBill({ ...bill, ...change })
      assert.equal(check.status, 'review')
      assert.ok(!check.usesEffectiveRates)
    }
    assert.equal(validateBill(read(source.replace('x $' + rates[0], 'x $8,30'))).status, 'review')
  }
})

test('concilia consumo, tarifa, básico y total con tolerancia de un centavo', () => {
  const bill = read(printed)
  assert.equal(validateBill({ ...bill, total: 211763 }).status, 'verified')
  for (const edit of [{ kwh: 1 }, { fixed: 100 }, { total: 211764 }, { taxes: {} }]) {
    assert.equal(validateBill({ ...bill, ...edit }).status, 'review')
  }
  const badRate = read(printed.replace('2,555', '3,555'))
  assert.equal(validateBill(badRate).status, 'review')
})

test('limita el redondeo del precio al último decimal impreso y a los kWh del tramo', () => {
  const source = `FECHA DE EMISION: 03/04/2025 PERIODO 02/25 CANT. DIAS 60
Consumo Total: 320 kWh
Cuota de servicio: $4,91
Primeros 320 kWh (1,2346 $/kWh) $395,09
Importe Básico: $400,00
IVA 21% $84,00
TOTAL $484,00`
  assert.equal(validateBill(read(source)).status, 'verified')
  assert.equal(validateBill(read(source.replace('1,2346', '1,234600'))).status, 'review')
  assert.equal(validateBill(read(source.replace('1,2346', '1,2345'))).status, 'review')
  assert.equal(validateBill(read(source.replace('400,00', '400,02'))).status, 'review')
  assert.equal(validateBill(read(source.replace('484,00', '484,02'))).status, 'review')
})

test('no inventa el porcentaje de IVA ni toma el de otra línea', () => {
  const bill = read(alternate.replace('I.V.A. 21%', 'IVA'))
  assert.deepEqual(bill.taxes, { IVA: 8925 })
  const reduced = read(alternate.replace('I.V.A. 21%', 'IVA (10,50 %)'))
  assert.deepEqual(reduced.taxes, { 'IVA 10,5%': 8925 })
  assert.deepEqual(read('IVA RESPONSABLE INSCRIPTO\nTOTAL $5,00').taxes, {})
  assert.deepEqual(read('IVA 27 % s/ $100,00 = $27,00').taxes, { 'IVA 27%': 2700 })
})

test('identifica talones repetidos y advierte si muestran totales distintos', () => {
  assert.equal(validateBill(read(printed + '\nTotal a pagar $2.117,62')).status, 'verified')
  const conflict = read('SUB-TOTAL $11,00 TOTAL $22,00\n' + alternate)
  assert.equal(conflict.total, 51425)
  assert.equal(validateBill(conflict).status, 'review')
  assert.equal(read('SUB-TOTAL $1,00').total, null)
})

test('reconstituye líneas partidas y avisa si un precio por kWh está mal formado', () => {
  assert.deepEqual(read(printed.replaceAll(' ', '\n')), read(printed))
  const malformed = read(printed.replace('1,500000', '1..2'))
  assert.equal(malformed.tiers.length, 1)
  assert.ok(malformed.notes.some(note => note.includes('tramos')))
})

// Synthetic values with the account, two installments and charge labels in EPE's public guide.
test('distingue precio mensual de cuota cobrada y lee impuestos con base entre paréntesis', () => {
  const bill = read(`Liq. de Serv. Públicos Nº: 00042-00123654
Número de Cliente: 012345678
Dirección del Suministro 9 DE JULIO
Fecha de emisión: 18/06/2025
Periodo 3/2025
Cant. Días 60
Consumo Total: 150 kWh
Importe Total Cuota 1 $***674,25
Importe Total Cuota 2 $***674,25
Cuota de servicio : 50,00000 $/Mes    $***100,00
Primeros 150 KWh ( 6,00000 $/kWh)   $***900,00
Importe Básico : $***1.000,00
Ley N°6604-FER (1,50% del Básico) $***15,00
Ord. Mun. N.° 1592/62 (0,60% del Básico) $***6,00
Ord. Mun. N.° 1618/62 (1,80% del Básico) $***18,00
Ley N.° 7797 (6,00% del Básico) $***60,00
Cuota de Alumbrado Público (C.A.P.) $***30,00
CONSUMIDOR FINAL
(21,00% sobre básico más C.A.P) $***216,30
Ley N°12692 Energías Renovables $***3,20
Subtotal: $***348,50
TOTAL $***1.348,50
IVA CONSUMIDOR FINAL S/Recargo $***10,00`)
  assert.equal(bill.account, '012345678')
  assert.equal(bill.invoice, '00042-00123654')
  assert.equal(bill.fixed, 10000)
  assert.equal(bill.total, 134850)
  assert.equal(bill.taxes['C.A.P.'], 3000)
  assert.equal(bill.taxes['IVA 21%'], 21630)
  assert.equal(validateBill(bill).status, 'verified')
})

test('lee las dos partes de números de factura separados por espacio', () => {
  assert.equal(read('Factura B Nº 001 001231').invoice, '001-001231')
  assert.equal(read('Liq. de Serv. Públicos Nº: 00042 00123654').invoice, '00042-00123654')
  assert.equal(read('Factura Nº 00042-00123654').invoice, '00042-00123654')
})
test('evita usar una cuota como total y aparta importes incompatibles', () => {
  const split = 'CUOTA 1 TOTAL A PAGAR $257,13 CUOTA 2 TOTAL A PAGAR $257,12'
  assert.equal(read(alternate.replace('TOTAL A PAGAR', 'TOTAL') + '\n' + split).total, 51425)
  assert.equal(read('TOTAL $150,00 TOTAL A PAGAR $200,00').total, null)
  assert.equal(read('CUOTA 1 TOTAL A PAGAR $123,00').total, null)
  assert.equal(read('IMPORTE BASICO $100,00 IVA 21% $21,00 TOTAL $121,00 TOTAL $60,50').total, 12100)
})

test('descarta cuotas con recargo aunque la fecha se interponga y ambas sean iguales', () => {
  const slips = `Vencimiento con Recargo Cuota 1 Fecha: 12/04/2025 Importe Total: $***260,00
Vencimiento con Recargo Cuota 2 Fecha: 12/05/2025 Importe Total: $***260,00`
  assert.equal(read(slips).total, null)
  assert.deepEqual(read(alternate + '\n' + slips), read(alternate))
  assert.deepEqual(read(alternate + '\n' + slips.replace('260,00', '260,01')), read(alternate))
})
