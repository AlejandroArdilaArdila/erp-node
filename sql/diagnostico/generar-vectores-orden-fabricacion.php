<?php
/**
 * Vectores de prueba de las órdenes de fabricación (fase 4a, docs/product-manager.md) con la
 * aritmética del ERP clásico: Mo::processBOM (líneas desde la lista de materiales) y
 * Mo::updateProduction (escalar al cambiar la cantidad), copiadas tal cual de
 * htdocs/mrp/class/mo.class.php, con el price2num real de htdocs/core/lib/functions.lib.php.
 * No abre la base: las listas van en memoria (no se pueden correr las clases reales porque
 * MoLine::create escribe). Los resultados están congelados en
 * libs/domain/src/fabricacion/orden-fabricacion-reglas.spec.ts.
 *
 *   php sql/diagnostico/generar-vectores-orden-fabricacion.php /ruta/al/htdocs
 */

$htdocs = $argv[1] ?? '/var/www/erp-mercaboy/erp/htdocs';
define('DOL_DOCUMENT_ROOT', $htdocs);
$conf = new stdClass();
$conf->global = new stdClass();
require DOL_DOCUMENT_ROOT.'/core/lib/functions.lib.php';
$langs = null;

function lista($id, $qty, $lineas)
{
	$o = new stdClass();
	$o->id = $id;
	$o->qty = $qty;
	$o->lines = array();
	foreach ($lineas as $i => $l) {
		$x = new stdClass();
		$x->id = $l['id'];
		$x->fk_product = $l['p'];
		$x->qty = $l['qty'];
		$x->qty_frozen = $l['frozen'] ?? 0;
		$x->efficiency = $l['eff'] ?? 1;
		$x->fk_bom_child = $l['child'] ?? null;
		$x->position = $i + 1;
		$o->lines[] = $x;
	}
	return $o;
}

/** Mo::processBOM sin escribir: devuelve [producto, cantidad] o un error. */
function processBOM($bom, $quantity, $listas, &$salida)
{
	$error = 0;
	$quantity /= $bom->qty;
	foreach ($bom->lines as $line) {
		$quantity_line = !$line->qty_frozen ? $line->qty * $quantity / (!empty($line->efficiency) ? $line->efficiency : 1) : $line->qty;
		if ($line->fk_bom_child > 0) {
			$error += processBOM($listas[$line->fk_bom_child], $quantity_line, $listas, $salida);
		} else {
			$qty = (float) price2num($quantity_line, 'MS');
			if ($qty <= 0) {
				$error++;
				$salida[] = array('error' => 'BadValueForquantityToConsume');
			} else {
				$salida[] = array('id' => $line->id, 'qty' => (string) $qty);
			}
		}
		if ($error) {
			break;
		}
	}
	return $error;
}

$listas = array(
	// Listas de mercavil031126 (BOM2612-0001, -0002 y -0004)
	3 => lista(3, 1, array(
		array('id' => 7, 'p' => 6834, 'qty' => 1), array('id' => 8, 'p' => 6831, 'qty' => 1),
		array('id' => 9, 'p' => 6832, 'qty' => 2), array('id' => 13, 'p' => 6856, 'qty' => 0.25),
	)),
	4 => lista(4, 50, array(
		array('id' => 14, 'p' => 6837, 'qty' => 50), array('id' => 16, 'p' => 6857, 'qty' => 0.5),
	)),
	6 => lista(6, 100, array(
		array('id' => 22, 'p' => 6848, 'qty' => 6), array('id' => 23, 'p' => 6849, 'qty' => 18),
	)),
	// Merma, cantidad fija, eficiencia 0 y tercios
	20 => lista(20, 1, array(
		array('id' => 201, 'p' => 1, 'qty' => 3, 'eff' => 0.8),
		array('id' => 202, 'p' => 2, 'qty' => 1, 'eff' => 0.3),
		array('id' => 203, 'p' => 3, 'qty' => 2, 'frozen' => 1),
		array('id' => 204, 'p' => 4, 'qty' => 1.5, 'eff' => 0),
	)),
	21 => lista(21, 3, array(
		array('id' => 211, 'p' => 1, 'qty' => 1),
		array('id' => 212, 'p' => 2, 'qty' => 1, 'eff' => 0.7),
		array('id' => 213, 'p' => 3, 'qty' => 0.000015),
	)),
	// Sublistas: 30 usa 31 (y 31 usa 32, fija)
	30 => lista(30, 1.5, array(
		array('id' => 301, 'p' => 1, 'qty' => 2, 'child' => 31),
		array('id' => 302, 'p' => 2, 'qty' => 0.75),
	)),
	31 => lista(31, 4, array(
		array('id' => 311, 'p' => 5, 'qty' => 1),
		array('id' => 312, 'p' => 6, 'qty' => 0.5, 'eff' => 0.9),
		array('id' => 313, 'p' => 7, 'qty' => 3, 'frozen' => 1, 'child' => 32),
	)),
	32 => lista(32, 2, array(
		array('id' => 321, 'p' => 8, 'qty' => 1),
	)),
	// Cantidad que redondea a 0
	40 => lista(40, 1, array(
		array('id' => 401, 'p' => 1, 'qty' => 0.000001),
	)),
);

$casos = array(
	array('lista' => 3, 'qty' => 12),
	array('lista' => 4, 'qty' => 200),
	array('lista' => 6, 'qty' => 300),
	array('lista' => 20, 'qty' => 10),
	array('lista' => 20, 'qty' => 1),
	array('lista' => 21, 'qty' => 7),
	array('lista' => 21, 'qty' => 1),
	array('lista' => 30, 'qty' => 3),
	array('lista' => 40, 'qty' => 1),
);

$res = array('processBOM' => array(), 'updateProduction' => array());
foreach ($casos as $c) {
	$salida = array();
	processBOM($listas[$c['lista']], (float) $c['qty'], $listas, $salida);
	$res['processBOM'][] = array('lista' => $c['lista'], 'qty' => $c['qty'], 'lineas' => $salida);
}

// Mo::updateProduction: $qty = $newQty * $moLine->qty / $oldQty; price2num($qty, 'MS')
foreach (array(array(12, 5, 1), array(12, 5, 2), array(200, 7, 0.5), array(3, 10, 0.33333), array(7, 3, 1.2)) as $u) {
	list($old, $new, $lineqty) = $u;
	$qty = $new * $lineqty / $old;
	$res['updateProduction'][] = array('vieja' => $old, 'nueva' => $new, 'linea' => $lineqty, 'qty' => (string) (float) price2num($qty, 'MS'));
}

echo json_encode($res, JSON_PRETTY_PRINT)."\n";
