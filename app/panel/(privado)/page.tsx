import {
  listarOperaciones,
  obtenerConfig,
  TOTAL_NUMEROS,
  vendedoresPublicos,
} from "@/lib/rifa";
import { exigirSocio } from "@/lib/sesion";
import { headers } from "next/headers";
import Link from "next/link";
import { efectivo } from "../acciones";
import VentasPorVendedor from "../VentasPorVendedor";
import { CopiarEnlace } from "../componentes";
import {
  Avisos,
  boton,
  campo,
  etiqueta,
  ListaOperaciones,
  pesos,
  Tarjeta,
} from "../ui";

// Cuenta de desarrollo. Solo se excluye del desglose por vendedor.
const SOCIO_DESARROLLO_ID = 1;

export default async function Page({
  searchParams,
}: {
  searchParams: { ok?: string; error?: string };
}) {
  const socio = await exigirSocio();
  const [config, operaciones, vendedores] = await Promise.all([
    obtenerConfig(),
    listarOperaciones(),
    vendedoresPublicos(),
  ]);

  const vendidas = operaciones.filter((o) => o.estado === "confirmada");
  const pendientes = operaciones.filter((o) => o.estado === "pendiente");
  const reservadas = operaciones.filter((o) => o.estado === "reservada");
  const sinRendir = vendidas.filter((o) => o.medio === "efectivo" && !o.rendido);
  const disponibles =
    TOTAL_NUMEROS - vendidas.length - pendientes.length - reservadas.length;
  const mias = operaciones.filter(
    (o) => o.vendedor_id === socio.id && o.estado !== "vencida" && o.estado !== "liberada"
  );

  const vencidas = operaciones.filter(
    (o) => o.vendedor_id === socio.id && o.estado === "vencida"
  );

  // Las ventas de socios dados de baja también integran el total del panel.
  const resumen = new Map<number | null, { nombre: string; vendidas: number; porVerificar: number }>(
    vendedores.map(({ id, nombre }) => [id, { nombre, vendidas: 0, porVerificar: 0 }])
  );
  for (const op of [...vendidas, ...pendientes]) {
    const vendedor = resumen.get(op.vendedor_id) ?? {
      nombre: op.vendedor_nombre || "Sin asignar",
      vendidas: 0,
      porVerificar: 0,
    };
    if (op.estado === "confirmada") vendedor.vendidas++;
    else vendedor.porVerificar++;
    resumen.set(op.vendedor_id, vendedor);
  }
  // Cada grupo empieza por el ID cuyo nombre se muestra. Agrupar solo
  // después de contar conserva las ventas históricas de cuentas inactivas.
  resumen.delete(SOCIO_DESARROLLO_ID);
  const usados = new Set<number>();
  for (const grupo of (process.env.GRUPOS_VENDEDORES || "").split(",")) {
    const ids = grupo.trim().split(":").map(Number);
    if (ids.length < 2 || new Set(ids).size !== ids.length ||
        ids.some(id => !Number.isSafeInteger(id) || id <= 0 || usados.has(id))) continue;
    const [principal, ...alias] = ids;
    const destino = resumen.get(principal);
    if (!destino) continue;
    for (const id of alias) {
      const origen = resumen.get(id);
      if (!origen) continue;
      destino.vendidas += origen.vendidas;
      destino.porVerificar += origen.porVerificar;
      resumen.delete(id);
    }
    ids.forEach(id => usados.add(id));
  }
  const porVendedor = Array.from(resumen, ([id, datos]) => ({ id, ...datos }))
    .sort((a, b) => b.vendidas - a.vendidas);

  const cabeceras = headers();
  const origen = `${cabeceras.get("x-forwarded-proto") ?? "http"}://${cabeceras.get("host")}`;
  const enlace = `${origen}/rifa?v=${socio.id}`;

  return (
    <>
      <div>
        <h1 className="font-display text-4xl sm:text-5xl tracking-tight">
          {config.nombre}
        </h1>
        {!config.activa && (
          <p className="mt-4 rounded-2xl border border-gold-rotary bg-gold-rotary/15 px-5 py-4 text-sm font-semibold">
            Modo de prueba: todo lo que se cargue ahora se borra al activar la
            rifa desde{" "}
            <Link className="underline" href="/panel/configuracion">
              Configuración
            </Link>
            .
          </p>
        )}
      </div>
      <Avisos searchParams={searchParams} />

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Cifra etiqueta="Vendidos" valor={vendidas.length} />
        <Cifra etiqueta="Por verificar" valor={pendientes.length} destacada={pendientes.length > 0} />
        <Cifra etiqueta="Reservados" valor={reservadas.length} />
        <Cifra etiqueta="Disponibles" valor={disponibles} />
        <Cifra etiqueta="Recaudado" valor={pesos.format(vendidas.length * config.precio)} />
        <Cifra
          etiqueta="Efectivo sin rendir"
          valor={pesos.format(sinRendir.length * config.precio)}
        />
      </dl>

      <VentasPorVendedor vendedores={porVendedor} />

      <Tarjeta titulo="Pagos por verificar">
        <ListaOperaciones
          operaciones={pendientes}
          volver="/panel"
          vacio="No hay comprobantes esperando revisión."
        />
      </Tarjeta>

      <div className="grid gap-8 lg:grid-cols-2">
        <Tarjeta titulo="Tu enlace de vendedor" oscura>
          <p className="text-white/70">
            Compartilo con quien quiera comprar: las ventas que entren por acá
            quedan a tu nombre.
          </p>
          <p className="mt-5 break-all rounded-2xl bg-white/10 px-4 py-3 font-mono text-sm">
            {enlace}
          </p>
          <div className="mt-5">
            <CopiarEnlace enlace={enlace} />
          </div>
        </Tarjeta>

        <Tarjeta titulo="Registrar venta en efectivo">
          <form action={efectivo} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="volver" value="/panel" />
            <label className={etiqueta}>
              Número
              <input name="numero" type="number" min={1} max={TOTAL_NUMEROS} required className={campo} />
            </label>
            <label className={etiqueta}>
              Vendedor
              <select name="vendedor" defaultValue={socio.id} required className={campo}>
                {vendedores.map((vendedor) => (
                  <option key={vendedor.id} value={vendedor.id}>
                    {vendedor.nombre}
                  </option>
                ))}
              </select>
            </label>
            <label className={etiqueta}>
              Comprador
              <input name="nombre" required minLength={3} maxLength={80} className={campo} />
            </label>
            <label className={etiqueta}>
              Teléfono
              <input name="telefono" type="tel" required maxLength={30} className={campo} />
            </label>
            <button className={`${boton} sm:col-span-2`}>
              Marcar número como vendido
            </button>
          </form>
        </Tarjeta>
      </div>

      <Tarjeta titulo="Tus ventas">
        <ListaOperaciones
          operaciones={mias}
          permitirCobro
          volver="/panel"
          vacio="Todavía no entraron ventas por tu enlace."
        />
        {vencidas.length > 0 && (
          <details className="mt-5">
            <summary className="cursor-pointer font-bold">
              Reservas vencidas ({vencidas.length})
            </summary>
            <p className="my-3 text-sm">
              Un vencimiento no acredita un pago. Revisá posibles reintentos y
              transferencias antes de registrar efectivo. Si algún número está
              ocupado, la compra completa se rechaza.
            </p>
            <ListaOperaciones operaciones={vencidas} permitirCobro volver="/panel" vacio="" />
          </details>
        )}
      </Tarjeta>
    </>
  );
}

function Cifra({
  etiqueta,
  valor,
  destacada,
}: {
  etiqueta: string;
  valor: number | string;
  destacada?: boolean;
}) {
  return (
    <div className={`rounded-3xl p-5 ${destacada ? "bg-gold-rotary" : "bg-white"}`}>
      <dt className="text-xs font-bold uppercase tracking-[0.18em] text-ink/60">
        {etiqueta}
      </dt>
      <dd className="mt-3 font-display text-3xl tracking-tight tabular-nums">
        {valor}
      </dd>
    </div>
  );
}
