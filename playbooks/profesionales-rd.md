---
nombre: SaaS para profesionales en República Dominicana
palabras: profesional, profesionales, contador, contadores, contable, despacho, abogado, abogados, notario, bufete, médico, medicos, médicos, doctor, doctora, consultorio, clínica, clinica, odontólogo, odontologo, dentista, psicólogo, psicologo, terapeuta, fisioterapeuta, nutricionista, paciente, pacientes, honorarios, expediente
---
# Guía del nicho: profesionales independientes en República Dominicana

Revisada en diciembre de 2026. Si algo de aquí contradice la ley vigente o la DGII, gana la fuente oficial.

## Cliente
- Profesional independiente o despacho pequeño (1-5 personas): contadores, médicos, odontólogos, psicólogos, abogados, notarios.
- Trabaja desde el móvil y habla con sus clientes por **WhatsApp**. El producto debe funcionar perfecto a 390 px y usar enlaces `wa.me` para avisos (el profesional pulsa y envía; no hace falta la API de WhatsApp).
- Paga por algo que le ahorra horas cada semana o le evita multas. Precios de suscripción en US$ (Paddle), montos de su negocio en RD$.

## Privacidad (Ley 172-13 de protección de datos personales)
- Los datos de **salud** son sensibles. Los centros y profesionales sanitarios pueden tratarlos conforme a la ley de salud y respetando el secreto profesional; el resto de datos sensibles requiere consentimiento expreso.
- Reglas para el producto:
  1. RLS estricta: cada profesional ve solo sus clientes/pacientes. Nada sensible en páginas públicas ni en el texto de los enlaces de WhatsApp (nunca diagnósticos, montos de deudas ni datos fiscales en el mensaje).
  2. Mínimo de datos: pide solo lo que la función necesita. Nada de cédula, diagnóstico o expediente completo en el MVP salvo que sea la función núcleo.
  3. Formularios públicos (reservas, subida de documentos) con casilla de consentimiento y enlace a /privacy.
  4. Archivos en un bucket **privado** de Supabase Storage con políticas por dueño y URLs firmadas de corta duración; nunca buckets públicos.
  5. Derechos del titular (acceso, rectificación, cancelación, oposición): el profesional puede exportar y borrar los datos de un cliente desde el panel.
  6. /privacy menciona la Ley 172-13, quién es el responsable (el profesional) y que los datos se alojan en servidores fuera del país.

## Impuestos y fechas (DGII)
- Facturación electrónica (Ley 32-23): obligatoria también para profesionales liberales con RNC. El plazo de pequeños, micro y no clasificados se prorrogó seis meses desde el 15 de mayo de 2026. La DGII ofrece un Facturador Gratuito.
- **El MVP no emite comprobantes fiscales (NCF / e-CF)**: eso exige certificación de la DGII. Puede registrar cobros y honorarios como "recibo interno, no es comprobante fiscal" y enlazar al facturador del profesional.
- Calendario mensual que importa a contadores y a sus clientes (si cae en fin de semana o feriado, pasa al siguiente día laborable):
  - Día 10: IR-3 (retenciones de asalariados) e IR-17 (otras retenciones).
  - Día 15: formatos 606 (compras), 607 (ventas), 608 (anulados) y 609 (pagos al exterior), aunque no haya operaciones.
  - Día 20: IT-1 (ITBIS), después de enviar el 606/607.

## Ideas que eligió la fábrica (de mejor a peor)
1. **Cierre del mes para contadores** — cada cliente del despacho recibe un enlace privado para subir (foto o PDF) sus facturas y gastos del mes; el contador ve un semáforo por cliente (documentos recibidos, 606/607 enviados, IT-1 presentado) contra las fechas del 10, 15 y 20, y manda recordatorios por WhatsApp con un toque. Gratis: 5 clientes; Pro: ilimitado. Por qué: dolor mensual y recurrente, las multas por vencimientos son reales, y no exige certificación fiscal ni datos de salud.
2. **Consultorio simple** (médicos, odontólogos, psicólogos) — reservas por enlace, recordatorios por WhatsApp y ficha mínima del paciente. Se puede partir de CitaFácil. Más exigente en privacidad (datos de salud).
3. **Casos y audiencias para abogados** — expedientes, plazos y audiencias con recordatorios, y control de honorarios cobrados y pendientes.
