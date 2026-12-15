// Node >= 22.15. Ejecutar con node --test tests/rifa.test.cjs
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const { PGlite } = require("@electric-sql/pglite");
const { PGLiteSocketServer } = require("@electric-sql/pglite-socket");
const postgres = require("postgres");

// Resolver los imports de Next en Node sin cargar la configuración del sitio.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./db" && context.parentURL.endsWith("/lib/rifa.ts"))
      return next("./db.ts", context);
    if (name === "postgres")
      return { shortCircuit: true, url: pathToFileURL(require.resolve("postgres")).href };
    return next(name, context);
  },
});
const rifa = require("../lib/rifa.ts");
hooks.deregister();

let db, server, sql;
before(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await server.start();
  sql = postgres(`postgres://postgres:postgres@${server.getServerConn()}/postgres`,
    { max: 1, prepare: false });
  globalThis.__sql = sql;
  // Solo tablas temporales de prueba. Nunca se ejecuta el migrador.
  await sql.unsafe(`
    CREATE TEMP TABLE socios (id int, nombre text, activo boolean);
    INSERT INTO socios VALUES (1, 'Vendedor', true);
    CREATE TEMP TABLE rifa_config (id int, nombre text, precio int, alias text,
      titular text, sorteo text, premio text, activa boolean);
    INSERT INTO rifa_config (id, precio, activa) VALUES (1, 100, true);
    CREATE TEMP TABLE operaciones (id serial PRIMARY KEY, numero int, estado text,
      medio text DEFAULT 'transferencia', comprador_nombre text, comprador_telefono text,
      vendedor_id int, token text UNIQUE, grupo text, vence_en timestamptz, prueba boolean,
      rendido boolean DEFAULT false, creado_en timestamptz DEFAULT now(),
      comprobante_en timestamptz, resuelto_en timestamptz, resuelto_por text);
    CREATE UNIQUE INDEX vivo ON operaciones (numero)
      WHERE estado IN ('reservada','pendiente','confirmada');
    CREATE TEMP TABLE comprobantes (operacion_id int PRIMARY KEY, mime text, nombre text, datos bytea);
    CREATE TEMP TABLE auditoria (socio_email text, accion text, operacion_id int, detalle text);
  `);
});
after(async () => {
  delete globalThis.__sql;
  await sql?.end();
  await server?.stop();
  await db?.close();
});

const socio = "socio@example.invalid";
const datos = { nombre: "Persona ficticia", telefono: "0000000000", vendedorId: 1 };
const reservar = (...numeros) => rifa.reservar({ ...datos, numeros });
const enviar = token => rifa.adjuntarComprobante(token, {
  nombre: "prueba.pdf", datos: Buffer.from("%PDF-1.4\n%%EOF"),
});
const vencer = token => sql`UPDATE operaciones SET vence_en = now() - interval '1 second' WHERE grupo = ${token}`;
const buscar = async numero => (await rifa.listarOperaciones()).find(o => o.numero === numero);

test("el vencimiento libera la grilla, pero admite comprobante tardío sin conflicto", async () => {
  const { token } = await reservar(1);
  const { id } = await buscar(1);
  await assert.rejects(rifa.confirmarPago(id, socio), /pendiente/);
  await vencer(token);
  assert.equal((await buscar(1)).estado, "vencida");
  assert.equal((await rifa.estadoPublico())[0], "disponible");
  await assert.rejects(rifa.confirmarPago(id, socio), /pendiente/);
  assert.deepEqual(await enviar(token), [1]);
  assert.equal((await buscar(1)).vence_en, null);
  await rifa.confirmarPago(id, socio);
  assert.equal((await buscar(1)).estado, "confirmada");
  await assert.rejects(rifa.confirmarPago(id, socio), /pendiente/);
});

test("un comprobante confirma manualmente el grupo completo una sola vez", async () => {
  const { token } = await reservar(2, 3);
  assert.deepEqual(await enviar(token), [2, 3]);
  await rifa.confirmarPago((await buscar(3)).id, socio);
  for (const n of [2, 3]) assert.equal((await buscar(n)).estado, "confirmada");
});

test("una venta en efectivo ya está confirmada y solo queda rendirla", async () => {
  await rifa.registrarEfectivo({ ...datos, numero: 4 }, socio);
  const { id, estado } = await buscar(4);
  assert.equal(estado, "confirmada");
  await assert.rejects(rifa.confirmarPago(id, socio), /pendiente/);
  await rifa.marcarRendido(id, socio);
  assert.equal((await buscar(4)).rendido, true);
});

test("si se vendió parte del grupo, no aceptar el comprobante para un subconjunto", async () => {
  const { token } = await reservar(5, 6);
  await vencer(token);
  await rifa.registrarEfectivo({ ...datos, nombre: "Otra persona", telefono: "1111111111", numero: 6 }, socio);
  await assert.rejects(enviar(token), /vendedor/);
  assert.equal((await buscar(5)).tiene_comprobante, false);
  assert.equal((await rifa.estadoPublico())[5], "vendido");
});

test("un reintento conserva su reserva y el intento anterior no puede reclamarla", async () => {
  const anterior = await reservar(7, 8);
  await vencer(anterior.token);
  const nueva = await reservar(8);
  const conflicto = await rifa.reservaPorToken(anterior.token);
  assert.equal(conflicto.estado, "conflicto");
  assert.deepEqual(conflicto.numeros, [7, 8]);
  await assert.rejects(enviar(anterior.token), /vendedor/);
  assert.equal((await rifa.reservaPorToken(nueva.token)).estado, "reservada");
  assert.equal((await buscar(7)).estado, "vencida");
  assert.deepEqual(await enviar(nueva.token), [8]);
  await assert.rejects(enviar(nueva.token), /Ya recibimos/);
});

test("un grupo histórico mixto conserva comprobante y estados sin confirmar parcialmente", async () => {
  const { token } = await reservar(9, 10);
  await enviar(token);
  const { id } = await buscar(9);
  await rifa.liberarOperacion((await buscar(10)).id, socio);
  assert.equal((await buscar(9)).grupo_incompleto, true);
  await assert.rejects(rifa.confirmarPago(id, socio), /incompleta/);
  assert.equal((await buscar(9)).estado, "pendiente");
  assert.equal((await buscar(10)).estado, "liberada");
  assert.ok(await rifa.obtenerComprobante(id));
  assert.equal((await sql`SELECT * FROM auditoria WHERE operacion_id = ${id}`).length, 0);
});

test("la compra individual anterior a los grupos funciona con su token", async () => {
  await reservar(11);
  const [{ token }] = await sql`UPDATE operaciones SET grupo = NULL WHERE numero = 11 RETURNING token`;
  assert.deepEqual(await enviar(token), [11]);
  await rifa.confirmarPago((await buscar(11)).id, socio);
  assert.equal((await buscar(11)).estado, "confirmada");
});

test("un archivo inválido no deja la reserva pendiente ni la confirma", async () => {
  const { token } = await reservar(12);
  await assert.rejects(rifa.adjuntarComprobante(token, {
    nombre: "prueba.pdf", datos: Buffer.from("sin firma"),
  }), /JPG/);
  assert.equal((await buscar(12)).estado, "reservada");
  assert.equal((await buscar(12)).tiene_comprobante, false);
});

const vendedor = { id: 1, email: socio };
const cobrar = (id, modo = "vigente") => rifa.cobrarReserva(id, vendedor, modo, true);

test("60 minutos solo para reservas nuevas, sin modificar el plazo anterior", async () => {
  const anterior = await reservar(13);
  await sql`UPDATE operaciones SET creado_en = now() - interval '20 minutes',
    vence_en = now() - interval '5 minutes' WHERE grupo = ${anterior.token}`;
  const antes = await buscar(13);
  assert.equal(antes.estado, "vencida");
  await reservar(14);
  const nueva = await buscar(14);
  assert.equal(nueva.vence_en - nueva.creado_en, 3600000);
  assert.deepEqual(await buscar(13), antes);
});

test("efectivo vigente exige vendedor y cobro explícito, conserva IDs y no duplica", async () => {
  await reservar(15, 16);
  const a = await buscar(15);
  const b = await buscar(16);
  await assert.rejects(rifa.cobrarReserva(a.id, vendedor, "vigente", false), /Confirmá/);
  await assert.rejects(rifa.cobrarReserva(a.id, { ...vendedor, id: 2 }, "vigente", true), /pertenece/);
  await assert.rejects(cobrar(a.id, "vencida"), /activas/);
  await cobrar(a.id);
  await assert.rejects(cobrar(b.id), /cambió/);
  for (const original of [a, b]) {
    const venta = await buscar(original.numero);
    assert.equal(venta.id, original.id);
    assert.equal(venta.estado, "confirmada");
    assert.equal(venta.medio, "efectivo");
    assert.equal(venta.rendido, false);
    assert.equal(venta.comprador_nombre, original.comprador_nombre);
  }
  assert.equal((await sql`SELECT * FROM auditoria WHERE accion = 'cobrar_reserva'`).length, 2);
});

test("efectivo tardío conserva el historial y se cobra una sola vez", async () => {
  const { token } = await reservar(17, 18);
  const { id } = await buscar(17);
  await vencer(token);
  await assert.rejects(cobrar(id), /venció/);
  await cobrar(id, "vencida");
  await assert.rejects(cobrar(id, "vencida"), /Ya registraste/);
  const todas = await rifa.listarOperaciones();
  for (const n of [17, 18]) {
    const filas = todas.filter(o => o.numero === n);
    assert.equal(filas.length, 2);
    assert.ok(filas.some(o => o.estado === "vencida" && o.efectivo_registrado));
    const venta = filas.find(o => o.estado === "confirmada");
    assert.equal(venta.medio, "efectivo");
    assert.deepEqual(venta.compra, [17, 18]);
    assert.equal(venta.rendido, false);
    assert.equal(venta.vendedor_id, vendedor.id);
  }
  assert.equal((await sql`SELECT * FROM auditoria WHERE operacion_id = ${id} AND accion = 'cobrar_vencida'`).length, 1);
});

for (const estado of ["reservada", "pendiente", "confirmada"]) {
  test("rechaza todo el cobro tardío ante otra operación " + estado, async () => {
    const n = { reservada: 20, pendiente: 22, confirmada: 24 }[estado];
    const original = await reservar(n - 1, n);
    const { id } = await buscar(n - 1);
    await vencer(original.token);
    const otra = await rifa.reservar({ ...datos, nombre: "Otro comprador", telefono: "2222222222", numeros: [n] });
    if (estado !== "reservada") await enviar(otra.token);
    if (estado === "confirmada") await rifa.confirmarPago((await buscar(n)).id, socio);
    const antes = await rifa.listarOperaciones();
    await assert.rejects(cobrar(id, "vencida"), new RegExp("Conflicto.*" + n));
    assert.deepEqual(await rifa.listarOperaciones(), antes);
    assert.equal((await rifa.reservaPorToken(otra.token)).estado, estado);
    assert.equal((await rifa.estadoPublico())[n - 2], "disponible");
  });
}

test("un comprobante recibido impide convertir la transferencia en efectivo", async () => {
  const { token } = await reservar(25);
  await enviar(token);
  const { id } = await buscar(25);
  await assert.rejects(cobrar(id), /comprobante/);
  await assert.rejects(cobrar(id, "vencida"), /comprobante/);
  assert.ok(await rifa.obtenerComprobante(id));
  assert.equal((await buscar(25)).estado, "pendiente");
});
