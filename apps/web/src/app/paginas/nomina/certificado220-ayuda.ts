/**
 * Ayuda de cada casilla del Formulario 220 (js/certificado220_ayuda.js de custom/nomina).
 * dian: instructivo de la DIAN. sistema: de dónde toma el valor el ERP.
 */
export const AYUDA_220: Record<string, { dian: string; sistema: string }> = {
  "36": {
    "dian": "Pagos por salarios: escriba el valor total de los pagos por salarios efectivamente realizados durante el período a toda persona natural residente en el país cuyos ingresos provengan de una relación laboral o legal y reglamentaria.\n\nSegún el artículo 127 del Código Sustantivo del Trabajo (en adelante CST), constituye salario no sólo la remuneración ordinaria, fija o variable, sino todo lo que recibe el trabajador en dinero o en especie como contraprestación directa del servicio, sea cualquiera la forma o denominación que se adopte, como primas, sobresueldos, bonificaciones habituales, valor del trabajo suplementario o de las horas extras, valor del trabajo en días de descanso obligatorio, porcentajes sobre ventas y comisiones.\n\nEn esta casilla no incluya los valores correspondientes a los conceptos comprendidos en las casillas 38 a 46.",
    "sistema": "Suma de las nóminas liquidadas del año (según la fecha final del período; las activas sin liquidar y las anuladas no cuentan): salario devengado (incluye los días de incapacidad pagados por la empresa, la EPS o la ARL), horas extras y recargos nocturnos, dominicales y festivos, y licencias remuneradas.\n\nSi en el año se pagó la liquidación de contrato, también suma el sueldo pendiente que se pagó en ella.\n\nTambién suma los domingos y festivos pagados a salario en los pagos anticipados de vacaciones (según la fecha del egreso)."
  },
  "37": {
    "dian": "Pagos realizados con bonos electrónicos o de papel de servicio, cheques, tarjetas, vales, etc.: escriba el valor total de los pagos realizados con bonos electrónicos o de papel de servicio, cheques, tarjetas, vales, etc., para ser utilizados en compra de gasolina, útiles escolares, compra de calzado y prendas de vestir y para ser utilizados en fines diferentes de los anteriores. Estos pagos son deducibles para el empleador y constituyen ingresos para el trabajador.\n\nNota 1: incluya en esta casilla los pagos por alimentación del trabajador o de su familia que devengue un salario mensual superior a 310 UVT.\n\nNota 2: no incluya en esta casilla los pagos por concepto de alimentación del trabajador o de su familia, cuyo salario mensual no exceda de 310 UVT, los cuales deberán ser registrados en la casilla 38 (Valor del exceso de los pagos por alimentación mayores a 41 UVT, art. 387-1 E.T.).\n\nNota 3: no incluya en esta casilla los ingresos que fueron reportados en la casilla 36 (Pagos por salarios).",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "38": {
    "dian": "Valor del exceso de los pagos por alimentación mayores a 41 UVT, art. 387-1 E.T.: cuando se trate de pagos que efectúen los patronos a favor de terceras personas, por concepto de la alimentación del trabajador o su familia, o por concepto del suministro de alimentación para éstos en restaurantes propios o de terceros, al igual que los pagos por concepto de la compra de vales o tiquetes para la adquisición de alimentos del trabajador o su familia, son deducibles para el empleador y no constituyen ingreso para el trabajador, sino para el tercero que suministra los alimentos o presta el servicio de restaurante, sometido a la retención en la fuente que le corresponda en cabeza de estos últimos, siempre que el salario del trabajador beneficiado no exceda de 310 UVT. Lo anterior sin menoscabo de lo dispuesto en materia salarial por el CST.\n\nCuando los pagos en el mes en beneficio del trabajador o de su familia, de que trata el inciso anterior excedan la suma de 41 UVT, el exceso constituye ingreso tributario del trabajador, sometido a retención en la fuente por ingresos laborales.\n\nLo dispuesto en este inciso no aplica para los gastos de representación de las empresas, los cuales son deducibles para estas.\n\nNota: no incluya en esta casilla ingresos que fueron reportados en la casilla 36 (Pagos por salarios).",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "39": {
    "dian": "Pagos por honorarios: escriba en esta casilla el valor total de los pagos por honorarios realizados a personas naturales que presten servicios, en el cual predomine el factor intelectual sobre el técnico, material, manual o mecánico; por lo general, este tipo de servicios es prestado por personas con un título profesional, o con una gran experiencia y habilidad en un área específica del conocimiento. También incluya en esta casilla el valor de los pagos o abonos en cuenta por concepto de emolumentos eclesiásticos, ya sean en dinero o en especie que se realicen en forma directa o indirecta con el propósito de compensar o retribuir el servicio personal del ministro del culto, sin distinción de la forma en que este se denomine y de la orientación o credo religioso que profese.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "40": {
    "dian": "Pagos por servicios: escriba en esta casilla el valor de los pagos o abonos en cuenta realizados por concepto de servicios. Se entiende por servicios toda actividad, labor o trabajo prestado por una persona jurídica o natural sin relación de dependencia laboral con quien contrata la ejecución y que se concreta en una obligación de hacer en la cual no predomina el factor intelectual, en la que lo técnico y lo manual prima sobre el intelecto, es decir, donde no hace falta una gran destreza mental e intelectual para prestarlo y se genera una contraprestación en dinero o especie.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "41": {
    "dian": "Pagos por comisiones: escriba en esta casilla el valor de los pagos o abonos en cuenta realizados por concepto de comisiones. Se entiende por comisiones las retribuciones de las actividades que impliquen ejecución de actos, operaciones, gestiones, encargos, mandatos, negocios, ventas, etc., a nombre propio, pero por cuenta ajena, tengan o no el carácter de actos comerciales, ejecutados por personas jurídicas o naturales.",
    "sistema": "Columna «comisión» de las nóminas liquidadas del año."
  },
  "42": {
    "dian": "Pagos por prestaciones sociales: escriba en esta casilla el valor de los pagos o abonos en cuenta realizados por concepto de prestaciones sociales, diferentes a las correspondientes a cesantías e intereses de cesantías efectivamente pagadas al empleado o abonadas en el fondo de cesantías y que deben ser registradas en las casillas 47 y 48 respectivamente. Las prestaciones sociales son beneficios legales adicionales al salario ordinario que el empleador paga a sus trabajadores vinculados mediante contrato de trabajo por sus servicios prestados. Estos dineros se deben reconocer al trabajador para atender necesidades o cubrir riesgos originados durante el desarrollo de su actividad laboral, dentro de las prestaciones sociales se encuentran los siguientes conceptos que han sido expresamente considerados por la ley laboral: la prima de servicios, el auxilio de cesantía e intereses sobre cesantías efectivamente pagadas al empleado (a incluir en la casilla 47), Auxilio de cesantía consignado al fondo de cesantías (a incluir en la casilla 48) las vacaciones y las dotaciones, entre otros.",
    "sistema": "Primas de servicios pagadas en la nómina de junio y diciembre + primas pagadas por egreso desde Nómina > Primas, incluidos los pagos anticipados de prima (según la fecha del egreso validado) + vacaciones pagadas en nómina (disfrutadas o compensadas) o por egreso.\n\nSi en el año se pagó la liquidación de contrato, también suma la prima y las vacaciones de esa liquidación."
  },
  "43": {
    "dian": "Pagos por viáticos: escriba el valor total de los pagos por viáticos realizados durante el período a los trabajadores para cubrir los gastos en que estos incurren en cumplimiento de sus funciones fuera de la sede habitual de trabajo: reconociendo principalmente, gastos de transporte, de manutención y alojamiento del trabajador. (Concepto 23959 del Ministerio del Trabajo del 13 de febrero de 2013).",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "44": {
    "dian": "Pagos por gastos de representación: escriba el valor total de los pagos efectuados en el período al trabajador a título de gastos de representación.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "45": {
    "dian": "Pagos por compensaciones por el trabajo asociado cooperativo: escriba el valor total de los pagos efectuados en el período por compensación realizada por el trabajo asociado cooperativo. Son compensaciones por el trabajo asociado cooperativo, los dineros que percibe un trabajador asociado a una cooperativa de trabajo asociado, siempre que el respectivo régimen de compensaciones y de trabajo esté debidamente registrado en el Ministerio del Trabajo, y que además se realicen los respectivos aportes a seguridad social.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "46": {
    "dian": "Otros pagos: escriba el valor de los demás pagos efectivamente realizados en el período por conceptos diferentes a los registrados en las casillas anteriores, siempre y cuando se hayan originado en la relación laboral o legal y reglamentaria o de cualquier otra naturaleza que constituyan renta de trabajo o de pensiones, incluyendo la compensación por servicios personales.",
    "sistema": "Auxilio de transporte + bonos recurrentes y ocasionales de las nóminas liquidadas del año.\n\nSi en el año se pagó la liquidación de contrato, también suma su auxilio de transporte y su bono."
  },
  "47": {
    "dian": "Auxilio de cesantía o intereses efectivamente pagados al empleado: escriba en esta casilla el valor que el empleador efectivamente haya pagado en el año gravable al trabajador por concepto de cesantías e intereses a las cesantías.\n\nNota: cuando los trabajadores se encuentren en el régimen tradicional del Código Sustantivo del Trabajo - CST no habrá lugar a reportar el auxilio de cesantía en esta casilla.",
    "sistema": "Intereses de cesantías pagados al empleado en la nómina (normalmente en enero).\n\nSi en el año se pagó la liquidación de contrato, también suma las cesantías y los intereses pagados directamente al empleado en esa liquidación."
  },
  "48": {
    "dian": "Auxilio de cesantía reconocido a trabajadores del régimen tradicional del CST, contenido en el Capítulo VII, Título VIII Parte Primera: escriba en esta casilla el valor el auxilio de cesantía reconocido en el periodo de aquellos trabajadores del régimen tradicional del Código Sustantivo del Trabajo -CST, contenido en el Capítulo VII, Título VIII Parte Primera. Lo anterior de conformidad con el artículo 1.2.1.20.7. del Decreto 1625 de 2016 Único Reglamentario en Materia Tributaria.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "49": {
    "dian": "Auxilio de cesantía consignado al fondo de cesantías: incluya el valor de las cesantías que el empleador haya abonado y consolidado a nombre del trabajador en el fondo de cesantías en el año gravable.",
    "sistema": "Cesantías registradas en Nómina > Cesantías cuyo egreso de consignación al fondo se validó en este año (según la fecha del egreso)."
  },
  "50": {
    "dian": "Pensiones de jubilación, vejez o invalidez: escriba el valor de los pagos efectuados al pensionado durante el período por concepto de pensiones de jubilación, vejez o invalidez.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "51": {
    "dian": "Apoyos económicos educativos financiados con recursos públicos, no reembolsables o condonados: incluya el valor de los apoyos económicos no reembolsables o condonados, entregados por el Estado o financiados con recursos públicos, para financiar programas educativos.\n\nLos créditos que son otorgados por una entidad del Estado o financiados con recursos públicos y que son condonados posteriormente por el cumplimiento de determinadas condiciones, se convierten en apoyos económicos no reembolsables o condonados para el beneficiario, y por ende, podrán ser tratados como ingresos no constitutivos de renta en el periodo gravable en el cual se haga efectiva la condonación.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "52": {
    "dian": "Total ingresos brutos: escriba el resultado de sumar los valores de las casillas 36 a 51.",
    "sistema": "Se calcula solo: suma de las casillas 36 a 51."
  },
  "53": {
    "dian": "Aportes obligatorios por salud: escriba el valor que efectivamente haya pagado en el período, a nombre del trabajador por concepto de aportes obligatorios de salud.",
    "sistema": "Aporte de salud descontado al empleado en las nóminas liquidadas del año, en los pagos anticipados de vacaciones y en la liquidación de contrato (según la fecha del egreso)."
  },
  "54": {
    "dian": "Aportes obligatorios a fondos de pensiones y solidaridad pensional a cargo del trabajador: escriba el valor que efectivamente haya sido deducido del ingreso laboral del trabajador por concepto de aportes obligatorios de pensiones y fondo de solidaridad pensional.",
    "sistema": "Aporte de pensión + fondo de solidaridad pensional descontados al empleado en las nóminas liquidadas del año, en los pagos anticipados de vacaciones y en la liquidación de contrato (según la fecha del egreso)."
  },
  "55": {
    "dian": "Cotizaciones voluntarias al régimen de ahorro individual con solidaridad - RAIS: incluya el valor que efectivamente haya sido deducido del ingreso laboral por concepto de aportes voluntarios al Régimen de Ahorro Individual con Solidaridad al Sistema General de Pensiones – RAIS., de que trata el artículo 55 del Estatuto Tributario y el artículo 1.2.1.12.9 del Decreto 1625 de 2016 Único Reglamentario en Materia Tributaria.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "56": {
    "dian": "Aportes voluntarios a fondos de pensiones: escriba el valor que efectivamente haya sido deducido del ingreso laboral a nombre del trabajador, por concepto de aportes voluntarios a fondos de pensiones voluntarias, de que trata el artículo 126-1 del Estatuto Tributario y el artículo 1.2.1.22.41 del Decreto 1625 de 2016 Único Reglamentario en Materia Tributaria.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "57": {
    "dian": "Aportes a cuentas AFC: escriba el valor que efectivamente haya girado en el período, a nombre del trabajador a entidades, como ahorro programado para adquisición de vivienda a cuentas AFC.",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "58": {
    "dian": "Aportes a cuentas AVC: escriba el valor que efectivamente haya sido deducido del ingreso laboral a nombre del trabajador al Fondo Nacional del Ahorro (FNA), como ahorro programado para adquisición de vivienda y/o educación a cuentas de Ahorro Voluntario Contractual (AVC).",
    "sistema": "El sistema no registra este concepto, por eso sale en 0. Si aplica para este empleado, digita el valor antes de generar el PDF."
  },
  "59": {
    "dian": "Ingreso laboral promedio de los últimos seis meses anteriores (numeral 4 art. 206 E.T.): para diligenciar esta casilla se deben tener en cuenta las siguientes situaciones: (i) en caso de retiro del trabajador o retiro de las cesantías, esta última cuando a ello hubiere lugar, (ii) cuando la relación laboral o legal y reglamentaria no ha finalizado, (iii) el caso de los trabajadores que no se hayan acogido a lo dispuesto en la Ley 50 de 1990.\n\nEn el primer evento, esto es, el retiro del trabajador, dicho término corresponderá a los últimos seis meses de vinculación laboral. Este criterio también aplica para el caso del retiro de cesantías (cuando a ello hubiere lugar), donde se contarán los seis meses antes de la fecha en que esto tuvo lugar y también para aquellas cesantías poseídas por los trabajadores a 31 de diciembre del 2016 en los respectivos fondos de cesantías o aquellas adeudadas por el patrono.\n\nEn el caso de que la relación laboral o legal y reglamentaria no haya finalizado, este término tomará en consideración los seis meses del año inmediatamente anterior del momento en que las cesantías se consignan o se consolidan y quedan disponibles en las cuentas individuales; esto último para el caso de los servidores públicos cuyo régimen corresponde al de cesantías anualizadas.\n\nEste criterio tiene como fundamento lo dispuesto en el numeral 3 del artículo 27 del Estatuto Tributario y el artículo 1.2.1.20.7 del Decreto 1625 de 2016.\n\nEl último caso corresponde al de los trabajadores que no se acogieron a lo dispuesto en la Ley 50 de 1990, caso en el cual para contar el término de seis meses se tomará el momento del reconocimiento por parte del empleador, con base en lo dispuesto en el inciso segundo del numeral tercero del artículo 27 del Estatuto Tributario.",
    "sistema": "Solo se calcula si hay valor en las casillas 47, 48 o 49: promedio mensual del total devengado (sin auxilio de transporte) de las nóminas liquidadas de los seis meses anteriores a la fecha final del período certificado."
  },
  "60": {
    "dian": "Valor de la retención en la fuente por ingresos laborales y de pensiones: escriba en esta casilla el total de las retenciones en la fuente a título del impuesto sobre la renta practicadas al trabajador o pensionado en el período.",
    "sistema": "Retención en la fuente descontada al empleado en las nóminas liquidadas del año y en los pagos anticipados de vacaciones y de prima (según la fecha del egreso)."
  },
  "75": {
    "dian": "Total retenciones año gravable: sume las casillas 60 y 74. Para los trabajadores o pensionados no obligados a declarar, el impuesto de renta y complementario a su cargo equivale al total de las retenciones que constan en esta casilla.",
    "sistema": "Se calcula sola: casilla 60 + casilla 74. La 74 (retenciones sobre otros ingresos) la diligencia el trabajador, por eso aquí se toma en 0."
  }
};
