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
