const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inflateRawSync, crc32 } = require("node:zlib");
const { readFileSync } = require("node:fs");
const ts = require("typescript");

function cargar(ruta, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync(require.resolve(ruta), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function("require", "exports", outputText)(name => imports[name] ?? require(name), exports);
  return exports;
}

const pedido = {
  numero: 7, comprador_nombre: "=Ejemplo & <nombre>", vendedor_nombre: "Alias", vendedor_id: 11,
  estado: "confirmada", medio: "efectivo", compra: [7], comprador_telefono: "+54 0123",
  creado_en: new Date("2026-12-17T02:30:00Z"),
};

function exportador(listar, socio = true) {
  const { POST } = cargar("../app/panel/exportar/route.ts", {
    "@/lib/sesion": { socioActual: async () => socio ? { id: 1 } : null },
    "@/lib/rifa": { listarOperaciones: listar, vendedoresPublicos: async () => [{ id: 4, nombre: "Principal" }] },
    "@/lib/grupos": cargar("../lib/grupos.ts"),
    "@/lib/columnas": cargar("../lib/columnas.ts"),
    "@/lib/xlsx": cargar("../lib/xlsx.ts"),
  });
  return params => POST(new Request("https://example.invalid/panel/exportar", {
    method: "POST", body: new URLSearchParams(params),
  }));
}

async function hoja(res) {
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.match(res.headers.get("content-disposition"), /\.xlsx"/);
  const zip = Buffer.from(await res.arrayBuffer());
  const archivos = {};
  let pos = 0;
  while (zip.readUInt32LE(pos) === 0x04034b50) {
    const inicio = pos + 30 + zip.readUInt16LE(pos + 26);
    const fin = inicio + zip.readUInt32LE(pos + 18);
    const data = inflateRawSync(zip.subarray(inicio, fin));
    assert.equal(crc32(data), zip.readUInt32LE(pos + 14));
    archivos[zip.toString("utf8", pos + 30, inicio)] = data.toString();
    pos = fin;
  }
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt32LE(zip.length - 6), pos);
  assert.equal(Object.keys(archivos).length, 6);
  return archivos["xl/worksheets/sheet1.xml"];
}

test("sin sesión o con opciones inválidas no consulta operaciones", async () => {
  const prohibido = () => assert.fail("consulta inesperada");
  assert.equal((await exportador(prohibido, false)()).status, 401);
  assert.equal((await exportador(prohibido)("alcance=9")).status, 400);
  assert.equal((await exportador(prohibido)("extra=Nota&extra=nota")).status, 400);
});

test("Excel en vivo, solo confirmadas, hora de Mendoza, alias y texto literal", async t => {
  const antes = process.env.GRUPOS_VENDEDORES;
  t.after(() => {
    if (antes === undefined) delete process.env.GRUPOS_VENDEDORES;
    else process.env.GRUPOS_VENDEDORES = antes;
  });
  process.env.GRUPOS_VENDEDORES = "4:11";
  const datos = [{ ...pedido, prueba: true }, { ...pedido, estado: "pendiente" }];
  const descargar = exportador(() => datos);
  assert.equal((await descargar()).status, 204);
  datos.push(pedido);
  const xml = await hoja(await descargar());
  assert.match(xml, /A1:E2/);
  assert.match(xml, /Principal/);
  assert.match(xml, /=Ejemplo &amp; &lt;nombre&gt;/);
  assert.doesNotMatch(xml, /Alias|0123|<f>/);
  assert.match(xml, new RegExp('r="D2" s="4"><v>' + (Date.UTC(2026,11,16)/86400000+25569)));
  assert.match(xml, /r="E2" s="6"><v>0.979166/);
});

test("activos e historial fuerzan estado, preservan reintentos y admiten columnas adicionales", async () => {
  const descargar = exportador(() => ["confirmada","pendiente","reservada","liberada","vencida"].map(
    (estado,i) => ({ ...pedido, estado, numero: [7,2,3,7,7][i], id: i })));
  const opciones = "orden=numero&campo=telefono&campo=original&campo=token&extra=Notas";
  const activos = await hoja(await descargar(opciones + "&alcance=1"));
  assert.match(activos, /A1:E4/);
  assert.match(activos, /r="A2" s="0"><v>2</);
  assert.match(activos, /Notas/);
  assert.match(activos, /Alias/);
  assert.match(activos, /\+54 0123/);
  assert.doesNotMatch(activos, /Vencido|Liberado|token|Ejemplo/);
  const todo = await hoja(await descargar(opciones + "&alcance=2"));
  assert.match(todo, /A1:E6/);
  assert.match(todo, /Vencido/);
  assert.match(todo, /Liberado/);
});
