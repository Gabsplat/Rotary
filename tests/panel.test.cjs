// Render del listado real sin arrancar Next ni invocar acciones de servidor.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

function cargar(ruta, imports) {
  const { outputText } = ts.transpileModule(readFileSync(require.resolve(ruta), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: ruta,
  });
  const exports = {};
  new Function("require", "exports", outputText)(name => imports[name] ?? require(name), exports);
  return exports;
}
const { ListaOperaciones } = cargar("../app/panel/ui.tsx", {
  "./acciones": {},
  "./componentes": cargar("../app/panel/componentes.tsx", { "lucide-react": {} }),
});
function render(estado, cambios = {}, permitirCobro = true) {
  const operacion = {
    id: 1, numero: 2, compra: [2, 3], estado, medio: "transferencia",
    comprador_nombre: "Prueba", comprador_telefono: "000000000", creado_en: new Date(),
    ...cambios,
  };
  return renderToStaticMarkup(React.createElement(ListaOperaciones, {
    operaciones: [operacion], permitirCobro, volver: "/panel",
  }));
}

test("Tus ventas distingue el cobro vigente del vencido y exige recibo explícito", () => {
  const activa = render("reservada");
  assert.match(activa, /Aceptar efectivo/);
  assert.match(activa, /type="checkbox"[^>]*required/);
  assert.match(activa, /2, 3/);
  assert.match(render("vencida"), /Verificar y registrar efectivo/);
  assert.doesNotMatch(render("reservada", {}, false), /Aceptar efectivo/);
  assert.doesNotMatch(render("vencida", { efectivo_registrado: true }), /Verificar y registrar/);
});

test("el panel separa comprobantes, grupos incompletos y rendición de ventas", () => {
  const pendiente = render("pendiente", { tiene_comprobante: true });
  assert.match(pendiente, /Confirmar pago/);
  assert.doesNotMatch(pendiente, /Aceptar efectivo/);
  assert.match(render("pendiente", { grupo_incompleto: true }), /Compra incompleta/);
  assert.doesNotMatch(render("vencida", { tiene_comprobante: true }), /Verificar y registrar/);
  const venta = render("confirmada", { medio: "efectivo" });
  assert.match(venta, /Marcar rendido/);
  assert.doesNotMatch(venta, /Aceptar efectivo/);
});

const VentasPorVendedor = cargar("../app/panel/VentasPorVendedor.tsx", {}).default;

test("el anillo representa las 100 ventas y conserva al vendedor sin ventas", () => {
  const vendedores = [43, 13, 10, 10, 9, 8, 5, 1, 1, 0].map((vendidas, id) => ({
    id, nombre: "Socio " + id, vendidas, porVerificar: 0,
  }));
  const html = renderToStaticMarkup(React.createElement(VentasPorVendedor, { vendedores }));
  assert.match(html, />100<\/span>/);
  assert.equal((html.match(/stroke-dasharray=/g) || []).length, 9);
  assert.match(html, /Socio 0 \(43/);
  assert.match(html, /Socio 9/);
});

test("sin ventas no dibuja segmentos ni divide por cero", () => {
  const vendedores = [{ id: 1, nombre: "Ana", vendidas: 0, porVerificar: 2 }];
  const html = renderToStaticMarkup(React.createElement(VentasPorVendedor, { vendedores }));
  assert.match(html, /Sin ventas confirmadas/);
  assert.match(html, />2<\/span>/);
  assert.doesNotMatch(html, /NaN|Infinity|stroke-dasharray/);
});

async function resumenPanel(t, grupos = "", datos = {}) {
  const previo = process.env.GRUPOS_VENDEDORES;
  t.after(() => {
    if (previo === undefined) delete process.env.GRUPOS_VENDEDORES;
    else process.env.GRUPOS_VENDEDORES = previo;
  });
  process.env.GRUPOS_VENDEDORES = grupos;
  const { default: Page } = cargar("../app/panel/(privado)/page.tsx", {
    "@/lib/rifa": {
      TOTAL_NUMEROS: 100,
      obtenerConfig: () => ({ activa: true, precio: 100 }),
      vendedoresPublicos: () => [
        { id: 1, nombre: "Desarrollo" },
        { id: 3, nombre: "Ana" },
        { id: 4, nombre: "Gabriel" },
      ],
      listarOperaciones: () => [
        { estado: "confirmada", vendedor_id: 2, vendedor_nombre: "Luis" },
        { estado: "confirmada", vendedor_id: null },
        { estado: "pendiente", vendedor_id: 3 },
        { estado: "confirmada", vendedor_id: 1 },
        { estado: "vencida", vendedor_id: 1 },
      ],
      ...datos,
    },
    "@/lib/sesion": { exigirSocio: () => ({ id: 1 }) },
    "next/headers": { headers: () => new Map() },
    "next/link": {},
    "../acciones": {},
    "../componentes": {},
    "../ui": { pesos: new Intl.NumberFormat("es-AR") },
    "@/lib/grupos": cargar("../lib/grupos.ts", {}),
    "../ExportarExcel": { default: () => null, __esModule: true },
    "../VentasPorVendedor": { default: VentasPorVendedor, __esModule: true },
  });
  const { props } = await Page({ searchParams: {} });
  const hijos = React.Children.toArray(props.children);
  const grafico = hijos.findIndex((h) => h.type === VentasPorVendedor);
  assert.ok(grafico > 0 && hijos[grafico - 1].type === "dl");
  return {
    total: hijos[grafico - 1].props.children[0].props.valor,
    filas: hijos[grafico].props.vendedores.map(v => [v.nombre, v.vendidas, v.porVerificar]),
  };
}

test("el desglose excluye solo al desarrollador y conserva históricos, pendientes y socios sin ventas", async t => {
  const { total, filas } = await resumenPanel(t);
  assert.equal(total, 3);
  assert.deepEqual(filas, [
    ["Luis", 1, 0], ["Sin asignar", 1, 0], ["Ana", 0, 1], ["Gabriel", 0, 0],
  ]);
});

test("agrupa por ID las ventas y pendientes sin unir homónimos ni alterar el total", async t => {
  const ventas = (id, cantidad) => Array.from({ length: cantidad }, () => ({
    estado: "confirmada", vendedor_id: id,
  }));
  const { total, filas } = await resumenPanel(t, "4:11", {
    vendedoresPublicos: () => [
      { id: 11, nombre: "Walter" }, { id: 4, nombre: "Walter Palacio" },
      { id: 12, nombre: "Walter" }, { id: 8, nombre: "Ana" },
    ],
    listarOperaciones: () => [
      ...ventas(11, 13), ...ventas(4, 9), ...ventas(8, 15),
      { estado: "pendiente", vendedor_id: 11 }, { estado: "pendiente", vendedor_id: 4 },
    ],
  });
  assert.equal(total, 37);
  assert.deepEqual(filas, [["Walter Palacio", 22, 2], ["Ana", 15, 0], ["Walter", 0, 0]]);
});

test("una configuración inválida o sin principal no descarta ventas", async t => {
  const { filas } = await resumenPanel(t, "99:2,3:3,4:abc,1:2");
  assert.deepEqual(filas, [["Luis", 1, 0], ["Sin asignar", 1, 0], ["Ana", 0, 1], ["Gabriel", 0, 0]]);
});

test("el exportador arranca con la plantilla de cinco columnas y datos de ejemplo", () => {
  const icono = () => null;
  const { default: Exportar } = cargar("../app/panel/ExportarExcel.tsx", {
    "@/lib/columnas": cargar("../lib/columnas.ts"),
    "lucide-react": { Check: icono, Download: icono, FileSpreadsheet: icono, Plus: icono, X: icono },
  });
  const html = renderToStaticMarkup(React.createElement(Exportar));
  assert.match(html, /Exportar Excel/);
  assert.match(html, /Ventas confirmadas/);
  assert.match(html, /Datos de ejemplo/);
  assert.match(html, /5 columnas/);
  assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 5);
  assert.match(html, /Descargar Excel/);
});
