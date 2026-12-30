import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Before the "Motivo de pérdida" field was a fixed dropdown, it was free
// text. This maps the historical free-text values found in production
// (pulled from a full export, not a partial view) to the current 7
// canonical options, preserving the original wording in an activity log
// entry. Matching is case/whitespace-insensitive since the same value
// shows up with different casing ("nunca respondió" / "NUNCA RESPONDIÓ").
// Safe to re-run — only touches values still present in the map below;
// once remapped, a prospect's lossReason becomes canonical and stops
// matching any key. "QUIERE MURETTO PERO EN PB" is deliberately left out
// of the map — kept as its own free text to recover those leads for a
// future project with ground-floor units.
const canonicalMap: Record<string, string> = {
  // Nunca respondió
  "no responden los asesores": "Nunca respondió",
  "el cliente ya no le respondió": "Nunca respondió",
  "dejó de responderle el cliente": "Nunca respondió",
  "dejó de responderle a su broker": "Nunca respondió",
  "dejó de responder": "Nunca respondió",
  "dejo de responder": "Nunca respondió",
  "no volvió a responder el cliente": "Nunca respondió",
  "no responde": "Nunca respondió",
  "lead incontactable, numero falso": "Nunca respondió",
  "nunca respondió": "Nunca respondió",
  "nunca respondió mensajes": "Nunca respondió",
  "lead nunca respondió": "Nunca respondió",
  "no se le pudo contactar, no tiene wa y siempre envio a buzon": "Nunca respondió",

  // Compró otro proyecto
  "compró en distrito country": "Compró otro proyecto",
  "compró en otro desarrollo con un asesor distinto": "Compró otro proyecto",
  "su esposo decidió apartar en otro proyecto": "Compró otro proyecto",
  "los hijos apartaron en country towers alegando que por las amenidades": "Compró otro proyecto",
  "se fueron por country towers con otro asesor": "Compró otro proyecto",
  "apartó santé con otra asesora (jaz kraken)": "Compró otro proyecto",
  "el esposo está con otra asesora también avanzando con covalia": "Compró otro proyecto",

  // Postergó su búsqueda, no le urge
  "la asesora comenta que se pone en contacto si al cliente le interesa continuar": "Postergó su búsqueda, no le urge",
  "el cliente no tiene prisa": "Postergó su búsqueda, no le urge",
  "solicita retomar en 6 meses": "Postergó su búsqueda, no le urge",
  "indeciso por el momento": "Postergó su búsqueda, no le urge",
  "pospusieron su búsqueda para fin de año": "Postergó su búsqueda, no le urge",
  "desinterés y falta de urgencia": "Postergó su búsqueda, no le urge",
  "como no le urge dice que retomará más adelante, ya que le gustó pero siente que no es el momento": "Postergó su búsqueda, no le urge",
  "es referido pero no quiere su hermana pasar su número, que él nos busca en su momento en caso de querer avanzar": "Postergó su búsqueda, no le urge",

  // Fuera de presupuesto
  "aún no están listos para usar su crédito infonavit, es la única forma en la que pueden adquirir": "Fuera de presupuesto",
  "necesitaba comprar con infonavit": "Fuera de presupuesto",
  "necesitaba que acepte infonavit": "Fuera de presupuesto",
  "se enfermó y se descapitalizó": "Fuera de presupuesto",

  // El proyecto no fue de su agrado
  "el cliente está más sobre una casa": "El proyecto no fue de su agrado",
  "la clienta desestimó baura porque quiere algo en ciudad": "El proyecto no fue de su agrado",
  "no le gustaron los accesos": "El proyecto no fue de su agrado",
  "quiere un desarrollo más pequeño, tipo 10 unidades": "El proyecto no fue de su agrado",
  "no le convencieron los espacios, si bien le agradó prefiere algo más amplio aunque sea en otra zona con su mismo presupuesto":
    "El proyecto no fue de su agrado",
  "prefieren casa": "El proyecto no fue de su agrado",
  "se manda a perdidos porque el cliente argumenta ya no buscar depto ahora quiere un terreno": "El proyecto no fue de su agrado",

  // No busca comprar en Mérida
  "su cliente prefirió querétaro": "No busca comprar en Mérida",

  // Otro (no encajan en ninguna de las 6 categorías reales)
  "en stand by hasta nuevo aviso, la cliente quiere construir en un terreno que ya es suyo": "Otro",
  "motivos personales/salud": "Otro",
  "se va a quedar con una sola unidad": "Otro",
  "quería una unidad ya apartada": "Otro",
  "apartaron la unidad que le interesaba": "Otro",
  "el de su interés, se vendió antes de que tomara su decisión": "Otro",
  "luego de buscar, quería el 30 de baura pero ya se apartó": "Otro",
  "querían el 12 de muretto, pero ya se firmó": "Otro",
  "le interesaba el 30 de baura": "Otro",
  "lead duplicado": "Otro",
  "deja los datos de otra persona que es la interesada en el dep": "Otro",
  "es un broker, se le compartió la información de baura para su cliente": "Otro",
};

function normalize(s: string) {
  return s.trim().toLowerCase();
}

async function main() {
  const lost = await prisma.prospect.findMany({
    where: { stage: "PERDIDO" },
    select: { id: true, lossReason: true },
  });

  let updated = 0;
  for (const p of lost) {
    const original = p.lossReason;
    const canonical = original === null ? "Otro" : canonicalMap[normalize(original)];
    if (!canonical || canonical === original) continue;

    await prisma.prospect.update({ where: { id: p.id }, data: { lossReason: canonical } });
    await prisma.activity.create({
      data: {
        prospectId: p.id,
        type: "ACTUALIZACION",
        content: original
          ? `Motivo de pérdida homologado al catálogo: "${original}" → "${canonical}"`
          : `Motivo de pérdida clasificado como "${canonical}" (no tenía motivo registrado)`,
        fromValue: original,
        toValue: canonical,
      },
    });
    updated++;
  }

  console.log(`Backfill de motivos de pérdida: ${updated}/${lost.length} prospectos actualizados.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
