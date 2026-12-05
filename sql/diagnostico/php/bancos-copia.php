<?php
/**
 * Banco de pruebas (solo para copias): saldo de cada cuenta bancaria según Dolibarr
 * (Account::solde) y su tipo, estado y cuenta contable, para comparar con la consulta de erp-node.
 * Lo llama comparar-bancos-web.mts. Solo lectura.
 *
 *   COPIA=mercaboy_prueba_… DOCUMENTOS=/tmp/…prueba… php83 sql/diagnostico/php/bancos-copia.php
 */
if (PHP_SAPI !== 'cli') exit(1);
$copia = getenv('COPIA');
if (!$copia || strpos($copia, 'prueba') === false) { fwrite(STDERR, "COPIA debe ser una base de prueba\n"); exit(1); }
$documentos = (string) getenv('DOCUMENTOS');
if ($documentos === '' || strpos($documentos, 'prueba') === false || strpos($documentos, '/var/www/') === 0) {
	fwrite(STDERR, "DOCUMENTOS debe ser una carpeta de prueba fuera de /var/www\n");
	exit(1);
}
$raiz = '/var/www/erp-mercaboy/erp/htdocs/';
chdir($raiz);
define('DOL_DATA_ROOT', $documentos);
require_once $raiz.'filefunc.inc.php';
$dolibarr_main_db_name = $copia;
$dolibarr_main_data_root = $documentos;
require_once $raiz.'master.inc.php';
if ($db->database_name !== $copia) { fwrite(STDERR, "No se conectó a la copia\n"); exit(1); }
require_once DOL_DOCUMENT_ROOT.'/compta/bank/class/account.class.php';
$salida = [];
$res = $db->query("SELECT rowid FROM ".MAIN_DB_PREFIX."bank_account ORDER BY rowid");
while ($o = $db->fetch_object($res)) {
	$a = new Account($db);
	$a->fetch((int) $o->rowid);
	$salida[] = [
		'id' => (int) $a->id, 'ref' => $a->ref, 'etiqueta' => $a->label, 'tipo' => (int) $a->type,
		'saldo' => price2num($a->solde(1), 'MT'), 'cerrada' => (int) $a->status === 1,
		'cuentaContable' => $a->account_number, 'conciliable' => (int) $a->rappro === 1,
		'uso' => (int) ($a->array_options['options_tipo_cuenta'] ?? 0),
	];
}
echo json_encode($salida, JSON_UNESCAPED_UNICODE), "\n";
