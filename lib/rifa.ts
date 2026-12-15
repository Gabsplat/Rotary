import { randomBytes } from "node:crypto";
import type { TransactionSql } from "postgres";
import { db } from "./db";

export const TOTAL_NUMEROS = 100;
export const MINUTOS_RESERVA = 60;
// El límite de Vercel para el cuerpo de una petición es 4,5 MB.
export const MAX_COMPROBANTE = 4 * 1024 * 1024;
export const MAX_NUMEROS_POR_COMPRA = 10;
// Números reservados sin pagar que puede acumular un mismo teléfono.
const MAX_RESERVADOS_POR_TELEFONO = 10;

export type Config = {
  nombre: string;
  precio: number;
  alias: string;
  titular: string;
  premio: string;
  sorteo: string;
  activa: boolean;
};

export type EstadoPublico = "disponible" | "reservado" | "vendido";

export type Operacion = {
  id: number;
  numero: number;
  // "vencida" incluye las reservas cuyo plazo pasó aunque nadie las haya pisado.
  estado: "reservada" | "pendiente" | "confirmada" | "liberada" | "vencida";
  medio: "transferencia" | "efectivo";
  comprador_nombre: string;
  comprador_telefono: string;
  vendedor_id: number | null;
  vendedor_nombre: string | null;
  vence_en: Date | null;
  prueba: boolean;
  rendido: boolean;
  creado_en: Date;
  resuelto_en: Date | null;
  resuelto_por: string | null;
  tiene_comprobante: boolean;
  grupo_incompleto: boolean;
  efectivo_registrado: boolean;
  // Todos los números de la misma compra, incluido este.
  compra: number[];
};

export class ErrorRifa extends Error {}

// Una reserva vencida sigue guardada como "reservada" hasta que alguien pide
// ese número; mientras tanto se la trata como libre.
const VIVA = `(o.estado IN ('pendiente', 'confirmada')
  OR (o.estado = 'reservada' AND o.vence_en > now()))`;

export async function obtenerConfig(): Promise<Config> {
  const [config] = await db()<Config[]>`
    SELECT nombre, precio, alias, titular, premio, sorteo, activa
    FROM rifa_config WHERE id = 1`;
  return config;
}

export async function estadoPublico(): Promise<EstadoPublico[]> {
  const filas = await db().unsafe<{ numero: number; estado: string }[]>(
    `SELECT o.numero, o.estado FROM operaciones o WHERE ${VIVA}`
  );
  const estados: EstadoPublico[] = Array(TOTAL_NUMEROS).fill("disponible");
  for (const fila of filas) {
    estados[fila.numero - 1] =
      fila.estado === "confirmada" ? "vendido" : "reservado";
  }
  return estados;
}

export async function vendedoresPublicos() {
  return db()<{ id: number; nombre: string }[]>`
    SELECT id, nombre FROM socios
    WHERE activo AND nombre <> '' ORDER BY nombre`;
}

function limpiarTexto(valor: unknown, max: number) {
  return String(valor ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function validarComprador(nombre: unknown, telefono: unknown) {
  const n = limpiarTexto(nombre, 80);
  const t = limpiarTexto(telefono, 30);
  if (n.length < 3) throw new ErrorRifa("Ingresá tu nombre y apellido.");
  if (t.replace(/\D/g, "").length < 8)
    throw new ErrorRifa("Ingresá un teléfono válido, con código de área.");
  return { nombre: n, telefono: t };
}

function validarNumero(numero: unknown) {
  const n = Number(numero);
  if (!Number.isInteger(n) || n < 1 || n > TOTAL_NUMEROS)
    throw new ErrorRifa("Número inválido.");
  return n;
}

function validarNumeros(numeros: unknown) {
  const lista = Array.isArray(numeros) ? numeros : [numeros];
  const unicos = Array.from(new Set(lista.map(validarNumero))).sort((a, b) => a - b);
  if (unicos.length === 0) throw new ErrorRifa("Elegí al menos un número.");
  if (unicos.length > MAX_NUMEROS_POR_COMPRA)
    throw new ErrorRifa(
      `Podés reservar hasta ${MAX_NUMEROS_POR_COMPRA} números por compra.`
    );
  return unicos;
}

// Clave que agrupa las operaciones de una misma compra.
const CLAVE_COMPRA = "COALESCE(o.grupo, o.token)";

async function validarVendedor(vendedorId: unknown) {
  const id = Number(vendedorId);
  if (!Number.isInteger(id) || id < 1) return null;
  const [socio] = await db()`SELECT id FROM socios WHERE id = ${id} AND activo`;
  return socio ? id : null;
}

export async function reservar(datos: {
  numeros?: unknown;
  numero?: unknown;
  nombre: unknown;
  telefono: unknown;
  vendedorId: unknown;
}) {
  const numeros = validarNumeros(datos.numeros ?? datos.numero);
  const { nombre, telefono } = validarComprador(datos.nombre, datos.telefono);
  const vendedorId = await validarVendedor(datos.vendedorId);
  if (!vendedorId) throw new ErrorRifa("Elegí quién te vendió el número.");
  const config = await obtenerConfig();
  const grupo = randomBytes(24).toString("base64url");

  const venceEn = await db().begin(async (tx) => {
    const [{ abiertas }] = await tx<{ abiertas: number }[]>`
      SELECT count(*)::int AS abiertas FROM operaciones
      WHERE comprador_telefono = ${telefono}
        AND estado = 'reservada' AND vence_en > now()`;
    if (abiertas + numeros.length > MAX_RESERVADOS_POR_TELEFONO)
      throw new ErrorRifa(
        "Ya tenés reservas sin pagar. Enviá esos comprobantes antes de reservar más números."
      );

    await tx`
      UPDATE operaciones SET estado = 'vencida', resuelto_en = now()
      WHERE numero IN ${tx(numeros)} AND estado = 'reservada' AND vence_en <= now()`;

    // Si otra persona ganó alguno de los números, el índice único descarta esa
    // fila; en ese caso se cancela la compra entera.
    const filas = await tx<{ numero: number; vence_en: Date }[]>`
      INSERT INTO operaciones
        (numero, estado, comprador_nombre, comprador_telefono, vendedor_id,
         token, grupo, vence_en, prueba)
      SELECT n, 'reservada', ${nombre}, ${telefono}, ${vendedorId},
             ${grupo} || '-' || n, ${grupo},
             now() + make_interval(mins => ${MINUTOS_RESERVA}), ${!config.activa}
      FROM unnest(${numeros}::int[]) AS n
      ON CONFLICT (numero)
        WHERE estado IN ('reservada', 'pendiente', 'confirmada')
        DO NOTHING
      RETURNING numero, vence_en`;
    if (filas.length < numeros.length) {
      const tomados = numeros.filter((n) => !filas.some((f) => f.numero === n));
      throw new ErrorRifa(
        tomados.length === 1
          ? `El ${tomados[0]} acaba de ser reservado por otra persona. Sacalo y probá de nuevo.`
          : `Los números ${tomados.join(", ")} acaban de ser reservados por otra persona. Sacalos y probá de nuevo.`
      );
    }
    return filas[0].vence_en;
  });

  return { token: grupo, numeros, venceEn };
}

// Estado de una compra para que el comprador la retome. Acepta el token de una
// compra de varios números o el de una operación individual.
export async function reservaPorToken(token: string) {
  const filas = await db()<
    { numero: number; estado: Operacion["estado"]; vence_en: Date | null }[]
  >`
    SELECT numero, estado, vence_en FROM operaciones
    WHERE COALESCE(grupo, token) = ${token}
    ORDER BY numero`;
  if (filas.length === 0) return null;
  const uniforme = filas.every((f) => f.estado === filas[0].estado);
  return {
    numeros: filas.map((f) => f.numero),
    estado: uniforme ? filas[0].estado : "conflicto",
    vence_en: uniforme ? filas[0].vence_en : null,
  };
}

const FIRMAS: { mime: string; firma: number[] }[] = [
  { mime: "image/jpeg", firma: [0xff, 0xd8, 0xff] },
  { mime: "image/png", firma: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "application/pdf", firma: [0x25, 0x50, 0x44, 0x46] },
];

// El tipo se decide por el contenido real, no por lo que declara el navegador.
function detectarMime(datos: Buffer) {
  return FIRMAS.find(({ firma }) => firma.every((byte, i) => datos[i] === byte))
    ?.mime;
}

export async function adjuntarComprobante(
  token: string,
  archivo: { nombre: string; datos: Buffer }
) {
  if (archivo.datos.length === 0) throw new ErrorRifa("El archivo está vacío.");
  if (archivo.datos.length > MAX_COMPROBANTE)
    throw new ErrorRifa("El comprobante supera los 4 MB.");
  const mime = detectarMime(archivo.datos);
  if (!mime) throw new ErrorRifa("El comprobante debe ser JPG, PNG o PDF.");

  return db().begin(async (tx) => {
    // Tras el vencimiento se admite el comprobante solo si la compra completa
    // sigue intacta. Bloquear antes de validar evita carreras con otra reserva.
    const operaciones = await tx<{ id: number; numero: number; estado: string }[]>`
      SELECT id, numero, estado FROM operaciones
      WHERE COALESCE(grupo, token) = ${token}
      ORDER BY id FOR UPDATE`;
    if (!operaciones.length) throw new ErrorRifa("No encontramos esa reserva.");
    if (operaciones.every((o) => ["pendiente", "confirmada"].includes(o.estado)))
      throw new ErrorRifa("Ya recibimos el comprobante de esta compra.");
    if (operaciones.some((o) => o.estado !== "reservada"))
      throw new ErrorRifa(
        "La reserva ya no está completa. No se guardó el comprobante. No vuelvas a pagar. Enviáselo a tu vendedor para revisar la compra."
      );

    await tx`
      UPDATE operaciones
      SET estado = 'pendiente', comprobante_en = now(), vence_en = NULL
      WHERE id IN ${tx(operaciones.map((o) => o.id))}`;
    const primera = operaciones.reduce((a, b) => (a.id < b.id ? a : b));
    await tx`
      INSERT INTO comprobantes (operacion_id, mime, nombre, datos)
      VALUES (${primera.id}, ${mime}, ${limpiarTexto(archivo.nombre, 120)},
              ${archivo.datos})`;
    return operaciones.map((o) => o.numero).sort((a, b) => a - b);
  });
}

// ---- Panel de socios ----

const CAMPOS_OPERACION = `
  o.id, o.numero, o.medio, o.comprador_nombre, o.comprador_telefono,
  o.vendedor_id, s.nombre AS vendedor_nombre, o.vence_en, o.prueba, o.rendido,
  o.creado_en, o.resuelto_en, o.resuelto_por,
  CASE WHEN o.estado = 'reservada' AND o.vence_en <= now()
    THEN 'vencida' ELSE o.estado END AS estado,
  EXISTS (
    SELECT 1 FROM comprobantes c JOIN operaciones x ON x.id = c.operacion_id
    WHERE COALESCE(x.grupo, x.token) = ${CLAVE_COMPRA}
  ) AS tiene_comprobante,
  EXISTS (
    SELECT 1 FROM operaciones x
    WHERE COALESCE(x.grupo, x.token) = ${CLAVE_COMPRA}
      AND x.estado <> o.estado
  ) AS grupo_incompleto,
  EXISTS (
    SELECT 1 FROM auditoria a
    WHERE a.operacion_id = o.id AND a.accion = 'cobrar_vencida'
  ) AS efectivo_registrado,
  ARRAY(
    SELECT x.numero FROM operaciones x
    WHERE COALESCE(x.grupo, x.token) = ${CLAVE_COMPRA}
    ORDER BY x.numero
  ) AS compra`;

export async function listarOperaciones(filtro?: { vendedorId?: number }) {
  const condicion = filtro?.vendedorId ? "WHERE o.vendedor_id = $1" : "";
  return db().unsafe<Operacion[]>(
    `SELECT ${CAMPOS_OPERACION}
     FROM operaciones o LEFT JOIN socios s ON s.id = o.vendedor_id
     ${condicion}
     ORDER BY o.creado_en DESC`,
    filtro?.vendedorId ? [filtro.vendedorId] : []
  );
}

// Comprobante de la compra a la que pertenece la operación.
export async function obtenerComprobante(operacionId: number) {
  const [fila] = await db()<{ mime: string; datos: Buffer }[]>`
    SELECT c.mime, c.datos
    FROM operaciones o
    JOIN operaciones x ON COALESCE(x.grupo, x.token) = COALESCE(o.grupo, o.token)
    JOIN comprobantes c ON c.operacion_id = x.id
    WHERE o.id = ${operacionId}
    LIMIT 1`;
  return fila ?? null;
}

async function auditar(
  tx: TransactionSql,
  email: string,
  accion: string,
  operacionId: number | null,
  detalle = ""
) {
  await tx`
    INSERT INTO auditoria (socio_email, accion, operacion_id, detalle)
    VALUES (${email}, ${accion}, ${operacionId}, ${detalle})`;
}

// El bloqueo incluye los números históricos, aunque se haya liberado alguno.
async function bloquearCompra(tx: TransactionSql, id: number) {
  return tx<{
    id: number; estado: string; numero: number; vendedor_id: number | null;
  }[]>`
    SELECT o.id, o.estado, o.numero, o.vendedor_id FROM operaciones o
    JOIN operaciones elegida ON COALESCE(o.grupo, o.token) = COALESCE(elegida.grupo, elegida.token)
    WHERE elegida.id = ${id}
    ORDER BY o.id FOR UPDATE OF o`;
}

export async function confirmarPago(id: number, email: string) {
  await db().begin(async (tx) => {
    const filas = await bloquearCompra(tx, id);
    if (!filas.some((o) => o.id === id && o.estado === "pendiente"))
      throw new ErrorRifa("La operación ya no está pendiente.");
    if (filas.some((o) => o.estado !== "pendiente"))
      throw new ErrorRifa("Compra incompleta. Revisá los números y el pago con el comprador.");
    await tx`
      UPDATE operaciones
      SET estado = 'confirmada', resuelto_en = now(), resuelto_por = ${email}
      WHERE id IN ${tx(filas.map((o) => o.id))}`;
    for (const fila of filas) await auditar(tx, email, "confirmar", fila.id);
  });
}

// Nunca convertir una pantalla de reserva vigente en un cobro tardío implícito.
export async function cobrarReserva(
  id: number,
  vendedor: { id: number; email: string },
  modo: string,
  recibido: boolean
) {
  if (!recibido || (modo !== "vigente" && modo !== "vencida"))
    throw new ErrorRifa("Confirmá que recibiste el efectivo por toda la compra.");

  await db().begin(async (tx) => {
    const filas = await bloquearCompra(tx, id);
    if (!filas.length || filas.some((o) => o.vendedor_id !== vendedor.id))
      throw new ErrorRifa("La reserva no pertenece a tus ventas.");
    const ids = filas.map((o) => o.id);
    const [control] = await tx`
      SELECT
        bool_and(estado = 'reservada' AND vence_en IS NOT NULL
                 AND vence_en > statement_timestamp()) AS vigente,
        bool_and(estado = 'vencida' OR (estado = 'reservada' AND vence_en IS NOT NULL
                 AND vence_en <= statement_timestamp())) AS vencida,
        EXISTS (SELECT 1 FROM comprobantes WHERE operacion_id IN ${tx(ids)}) AS comprobante,
        EXISTS (SELECT 1 FROM auditoria WHERE operacion_id IN ${tx(ids)}
                AND accion = 'cobrar_vencida') AS cobrada
      FROM operaciones WHERE id IN ${tx(ids)}`;
    if (control.cobrada) throw new ErrorRifa("Ya registraste el efectivo de esta reserva.");
    if (control.comprobante)
      throw new ErrorRifa("Hay un comprobante. Revisá la transferencia antes de cobrar.");
    if (modo === "vigente") {
      if (!control.vigente)
        throw new ErrorRifa("La reserva venció o cambió. Actualizá y revisá la compra.");
      await tx`
        UPDATE operaciones SET estado = 'confirmada', medio = 'efectivo',
          vence_en = NULL, resuelto_por = ${vendedor.email}, resuelto_en = now()
        WHERE id IN ${tx(ids)}`;
      for (const fila of filas)
        await auditar(tx, vendedor.email, "cobrar_reserva", fila.id, "Efectivo recibido");
      return;
    }

    if (!control.vencida)
      throw new ErrorRifa("La compra tiene operaciones activas o liberadas. Revisala antes de cobrar.");
    // Materializar solo el vencimiento de origen. La venta nueva tiene otro
    // grupo. El índice único arbitra incluso si otra reserva entra a la vez.
    await tx`
      UPDATE operaciones SET estado = 'vencida', resuelto_en = now()
      WHERE id IN ${tx(ids)} AND estado = 'reservada'`;
    const grupo = randomBytes(24).toString("base64url");
    const ventas = await tx<{ id: number; numero: number }[]>`
      INSERT INTO operaciones (numero, estado, medio, comprador_nombre, comprador_telefono,
        vendedor_id, token, grupo, prueba, resuelto_en, resuelto_por)
      SELECT numero, 'confirmada', 'efectivo', comprador_nombre, comprador_telefono,
        vendedor_id, ${grupo} || '-' || numero, ${grupo}, prueba, now(), ${vendedor.email}
      FROM operaciones WHERE id IN ${tx(ids)} ORDER BY numero
      ON CONFLICT (numero) WHERE estado IN ('reservada','pendiente','confirmada')
      DO NOTHING RETURNING id, numero`;
    const ocupados = filas.filter((o) => !ventas.some((v) => v.numero === o.numero));
    if (ocupados.length)
      throw new ErrorRifa(
        `Conflicto en número(s) ${ocupados.map((o) => o.numero).join(", ")}. No se registró ninguna venta. Revisá los pedidos.`
      );
    for (const fila of filas) {
      const venta = ventas.find((v) => v.numero === fila.numero)!;
      await auditar(tx, vendedor.email, "cobrar_vencida", fila.id, `Venta #${venta.id}`);
      await auditar(tx, vendedor.email, "efectivo", venta.id, `Reserva vencida #${fila.id}`);
    }
  });
}

export async function liberarOperacion(id: number, email: string) {
  await db().begin(async (tx) => {
    const [fila] = await tx<{ estado: string }[]>`
      UPDATE operaciones o
      SET estado = 'liberada', resuelto_en = now(), resuelto_por = ${email}
      FROM (SELECT id, estado FROM operaciones WHERE id = ${id} FOR UPDATE) previo
      WHERE o.id = previo.id
        AND previo.estado IN ('reservada', 'pendiente', 'confirmada')
      RETURNING previo.estado`;
    if (!fila) throw new ErrorRifa("La operación ya no está activa.");
    await auditar(tx, email, "liberar", id, `estaba ${fila.estado}`);
  });
}

export async function registrarEfectivo(
  datos: { numero: unknown; nombre: unknown; telefono: unknown; vendedorId: unknown },
  email: string
) {
  const numero = validarNumero(datos.numero);
  const { nombre, telefono } = validarComprador(datos.nombre, datos.telefono);
  const vendedorId = await validarVendedor(datos.vendedorId);
  if (!vendedorId) throw new ErrorRifa("Elegí el vendedor.");
  const config = await obtenerConfig();

  await db().begin(async (tx) => {
    await tx`
      UPDATE operaciones SET estado = 'vencida', resuelto_en = now()
      WHERE numero = ${numero} AND estado = 'reservada' AND vence_en <= now()`;
    const [fila] = await tx<{ id: number }[]>`
      INSERT INTO operaciones
        (numero, estado, medio, comprador_nombre, comprador_telefono,
         vendedor_id, token, prueba, resuelto_en, resuelto_por)
      VALUES
        (${numero}, 'confirmada', 'efectivo', ${nombre}, ${telefono},
         ${vendedorId}, ${randomBytes(24).toString("base64url")},
         ${!config.activa}, now(), ${email})
      ON CONFLICT (numero)
        WHERE estado IN ('reservada', 'pendiente', 'confirmada')
        DO NOTHING
      RETURNING id`;
    if (!fila)
      throw new ErrorRifa(`El número ${numero} ya está reservado o vendido.`);
    await auditar(tx, email, "efectivo", fila.id);
  });
}

export async function marcarRendido(id: number, email: string) {
  await db().begin(async (tx) => {
    const [fila] = await tx`
      UPDATE operaciones SET rendido = true
      WHERE id = ${id} AND medio = 'efectivo' AND estado = 'confirmada'
        AND NOT rendido
      RETURNING id`;
    if (!fila) throw new ErrorRifa("Esa venta no tiene efectivo por rendir.");
    await auditar(tx, email, "rendir", id);
  });
}

export async function guardarConfig(datos: Omit<Config, "activa">, email: string) {
  const precio = Math.trunc(Number(datos.precio));
  if (!Number.isFinite(precio) || precio < 0)
    throw new ErrorRifa("El precio no es válido.");
  await db().begin(async (tx) => {
    await tx`
      UPDATE rifa_config SET
        nombre = ${limpiarTexto(datos.nombre, 80) || "Rifa solidaria"},
        precio = ${precio},
        alias = ${limpiarTexto(datos.alias, 60)},
        titular = ${limpiarTexto(datos.titular, 80)},
        premio = ${limpiarTexto(datos.premio, 200)},
        sorteo = ${limpiarTexto(datos.sorteo, 200)}
      WHERE id = 1`;
    await auditar(tx, email, "configurar", null);
  });
}

// Ventas cargadas antes de activar que se conservan al activar: las vendidas y
// las que ya tienen comprobante esperando revisión.
export async function ventasAConservar() {
  const filas = await db()<{ numero: number }[]>`
    SELECT numero FROM operaciones
    WHERE prueba AND estado IN ('pendiente', 'confirmada')
    ORDER BY numero`;
  return filas.map((fila) => fila.numero);
}

// Pasa de modo prueba a ventas reales. Conserva las ventas y los comprobantes
// pendientes ya cargados, y borra el resto de las operaciones de prueba.
export async function activarRifa(email: string) {
  const config = await obtenerConfig();
  if (config.activa) throw new ErrorRifa("La rifa ya está activa.");
  if (!config.alias || !config.titular || config.precio <= 0)
    throw new ErrorRifa(
      "Antes de activar completá el precio, el alias o CBU y el titular."
    );
  await db().begin(async (tx) => {
    await tx`
      DELETE FROM operaciones
      WHERE prueba AND estado NOT IN ('pendiente', 'confirmada')`;
    const conservadas = await tx`
      UPDATE operaciones SET prueba = false WHERE prueba RETURNING id`;
    await tx`UPDATE rifa_config SET activa = true, activada_en = now() WHERE id = 1`;
    await auditar(
      tx,
      email,
      "activar",
      null,
      `${conservadas.length} ventas conservadas`
    );
  });
}
