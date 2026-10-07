<?php
/**
 * Tamnora Relay (harness.tamnora.com) — mailbox HTTP para el acceso remoto.
 *
 * cPanel compartido: no hay procesos Node ni WebSockets, solo PHP. El relay es
 * un mailbox con colas en SQLite:
 *
 *   browser  --a=send-->  [fila req]  --a=poll-->  daemon local
 *   browser  <--a=stream--  [filas res] <--a=push--  daemon local
 *
 * El daemon local (`tamnora bridge --tunnel relay`) no recibe conexiones:
 * solo llama hacia afuera. La consola estatica de console/ entra con el token
 * (?t=) y habla con su harness de la casa a traves del mailbox.
 *
 * Sin dependencias. SQLite via PDO. El archivo vive fuera del docroot cuando
 * es posible; si no, se blinda con .htaccess.
 */

declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED);
ini_set('display_errors', '0');
@set_time_limit(0);
@ignore_user_abort(false);

// El hosting corre PHP 7.4: polyfills de las funciones de 8.0 que usamos.
if (!function_exists('str_starts_with')) {
    function str_starts_with(string $haystack, string $needle): bool
    {
        return $needle === '' || strncmp($haystack, $needle, strlen($needle)) === 0;
    }
}
if (!function_exists('str_contains')) {
    function str_contains(string $haystack, string $needle): bool
    {
        return $needle === '' || strpos($haystack, $needle) !== false;
    }
}

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

const MAX_WAIT_BROWSER = 55.0; // espera inline de a=send (respuesta completa)
const MAX_WAIT_AGENT = 24.0;   // long-poll de a=poll
const MAX_WAIT_STREAM = 58.0;  // dieciocho por conexion SSE; el cliente reconecta con cursor
const EVENT_TTL = 24 * 3600;

function relayDataDir(): string
{
    // Fuera del docroot si se puede; si no, dentro pero blindado.
    $candidates = [
        dirname(__DIR__) . '/.tamnora-relay',
        __DIR__ . '/.relay-data',
    ];
    foreach ($candidates as $dir) {
        if (@mkdir($dir, 0775, true) || is_dir($dir)) {
            if (str_starts_with($dir, __DIR__)) {
                @file_put_contents($dir . '/.htaccess', "Require all denied\nOrder deny,allow\nDeny from all\n");
            }
            return $dir;
        }
    }
    $fallback = sys_get_temp_dir() . '/.tamnora-relay-' . substr(md5(__DIR__), 0, 8);
    @mkdir($fallback, 0775, true);
    return $fallback;
}

function relayDb(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $pdo = new PDO('sqlite:' . relayDataDir() . '/relay.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    ]);
    $pdo->exec('PRAGMA journal_mode=WAL');
    $pdo->exec('PRAGMA busy_timeout=4000');
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            token TEXT NOT NULL,
            rid TEXT NOT NULL,
            kind TEXT NOT NULL,
            seq INTEGER NOT NULL DEFAULT 0,
            payload TEXT NOT NULL,
            at INTEGER NOT NULL
        )'
    );
    $pdo->exec('CREATE INDEX IF NOT EXISTS ix_events ON events (token, rid, id)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS ix_events_at ON events (at)');
    $pdo->exec('CREATE TABLE IF NOT EXISTS tokens (
        token TEXT PRIMARY KEY,
        created INTEGER NOT NULL
    )');
    return $pdo;
}

function relayJson($data, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($data);
}

function relaySseHeaders(): void
{
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache, no-transform');
    header('X-Accel-Buffering: no');
    while (ob_get_level() > 0) {
        ob_end_flush();
    }
    flush();
}

function relaySseFrame(string $event, string $payload, ?int $id = null): void
{
    echo ($id !== null ? "id: {$id}\n" : '') . "event: {$event}\ndata: " . str_replace("\n", '', $payload) . "\n\n";
    flush();
}

function relayValidateToken(?string $token): bool
{
    return is_string($token) && preg_match('/^[A-Za-z0-9_-]{16,128}$/', $token) === 1;
}

function relayInsert(string $token, string $rid, string $kind, int $seq, string $payload): int
{
    $st = relayDb()->prepare('INSERT INTO events (token, rid, kind, seq, payload, at) VALUES (:token, :rid, :kind, :seq, :payload, :at)');
    $st->execute([':token' => $token, ':rid' => $rid, ':kind' => $kind, ':seq' => $seq, ':payload' => $payload, ':at' => time()]);
    return (int) relayDb()->lastInsertId();
}

function relayCurrentToken(): ?string
{
    $token = $_GET['t'] ?? null;
    if (!is_string($token) || relayValidateToken($token) === false) {
        return null;
    }
    $st = relayDb()->prepare('SELECT 1 FROM tokens WHERE token = :token');
    $st->execute([':token' => $token]);
    return $st->fetchColumn() ? $token : null;
}

function relayGc(): void
{
    try {
        relayDb()->prepare('DELETE FROM events WHERE at < :cutoff')->execute([':cutoff' => time() - EVENT_TTL]);
    } catch (Throwable $error) {
        // el GC nunca rompe el request
    }
}

function relayReadJson(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

$action = $_GET['a'] ?? '';

try {
    switch ($action) {
        case 'status':
            relayJson(['ok' => true, 'name' => 'tamnora relay', 'time' => time()]);
            break;

        case 'register':
            // Registro abierto: cada token define UN mailbox propio e
            // incomunicable con los demas. El token es el secreto compartido
            // entre el daemon local y la consola.
            $body = relayReadJson();
            $token = is_string($body['token'] ?? null) ? $body['token'] : ($_GET['t'] ?? null);
            if (relayValidateToken($token) === false) {
                relayJson(['ok' => false, 'error' => 'token invalido (16-128 chars alfanuméricos)'], 400);
                break;
            }
            relayDb()->prepare('INSERT OR IGNORE INTO tokens (token, created) VALUES (:token, :created)')
                ->execute([':token' => $token, ':created' => time()]);
            $st = relayDb()->prepare("SELECT COALESCE(MAX(id), 0) FROM events WHERE token = :token AND kind = 'req'");
            $st->execute([':token' => $token]);
            $cursor = (int) $st->fetchColumn();
            relayGc();
            relayJson(['ok' => true, 'cursor' => $cursor]);
            break;

        case 'poll': {
            // Agente: long-poll de requests del browser.
            $body = relayReadJson();
            $token = relayCurrentToken() ?: (is_string($body['token'] ?? null) ? $body['token'] : null);
            if ($token === null || relayValidateToken($token) === false) {
                relayJson(['ok' => false, 'error' => 'sin token o invalido'], 401);
                break;
            }
            $after = max(0, (int) ($body['after'] ?? 0));
            $wait = min(MAX_WAIT_AGENT, max(0.0, (float) ($body['wait'] ?? MAX_WAIT_AGENT)));
            $deadline = microtime(true) + $wait;
            $rowsQ = relayDb()->prepare(
                "SELECT id, payload FROM events WHERE token = :token AND kind = 'req' AND id > :after ORDER BY id LIMIT 32"
            );
            $rows = [];
            for (;;) {
                $rowsQ->execute([':token' => $token, ':after' => $after]);
                $rows = $rowsQ->fetchAll(PDO::FETCH_ASSOC);
                if ($rows !== [] || microtime(true) >= $deadline) {
                    break;
                }
                usleep(400000);
            }
            relayJson(['ok' => true, 'rows' => $rows]);
            break;
        }

        // ---------------------------------------------------------------
        // Del browser para su daemon
        // ---------------------------------------------------------------
        case 'send': {
            $body = relayReadJson();
            $token = relayCurrentToken() ?: (is_string($body['token'] ?? null) ? $body['token'] : null);
            if ($token === null || relayValidateToken($token) === false) {
                relayJson(['ok' => false, 'error' => 'sin token o invalido'], 401);
                break;
            }
            $path = is_string($body['path'] ?? null) ? $body['path'] : null;
            if ($path === null || !str_starts_with($path, '/')) {
                relayJson(['ok' => false, 'error' => 'falta "path" (/api/...)'], 400);
                break;
            }
            $method = strtoupper(is_string($body['method'] ?? null) ? $body['method'] : 'GET');
            $envelope = [
                'method' => in_array($method, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], true) ? $method : 'GET',
                'path' => $path,
                'headers' => is_array($body['headers'] ?? null) ? $body['headers'] : [],
                'body' => is_string($body['body'] ?? null) ? $body['body'] : null,
                'stream' => (bool) ($body['stream'] ?? false),
            ];
            // Puente de sesion: la cookie del dominio del relay es la sesion del
            // harness local (se la entrego el server via set-cookie y la guardo
            // la consola con el mismo nombre). El daemon la reenvia tal cual.
            if (isset($_SERVER['HTTP_COOKIE'])) {
                $envelope['headers']['cookie'] = $_SERVER['HTTP_COOKIE'];
            }
            $rid = (string) relayInsert($token, '', 'req', 0, json_encode($envelope, JSON_UNESCAPED_SLASHES));
            relayDb()->prepare('UPDATE events SET rid = :rid WHERE id = :id')->execute([':rid' => $rid, ':id' => $rid]);
            if ($envelope['stream']) {
                // El browser abre despues a=stream&rid=...; no esperamos aca.
                relayJson(['ok' => true, 'rid' => $rid]);
                break;
            }
            // Sincrono: esperamos la respuesta completa (una fila res con done).
            $wait = min(MAX_WAIT_BROWSER, max(0.0, (float) (ini_get('max_execution_time') ?: MAX_WAIT_BROWSER) - 2));
            $deadline = microtime(true) + $wait;
            $have = relayDb()->prepare(
                "SELECT payload FROM events WHERE token = :token AND rid = :rid AND kind = 'res' AND seq = -1 LIMIT 1"
            );
            $columns = [];
            for (;;) {
                $have->execute([':token' => $token, ':rid' => $rid]);
                $columns = $have->fetchAll(PDO::FETCH_COLUMN);
                if ($columns !== [] || microtime(true) >= $deadline) {
                    break;
                }
                usleep(350000);
            }
            $res = json_decode($columns[0] ?? 'null', true);
            if (!is_array($res)) {
                relayJson(['ok' => true, 'rid' => $rid, 'error' => 'timeout esperando al harness local', 'status' => 504, 'headers' => [], 'body' => ''], 200);
                break;
            }
            relayJson([
                'ok' => true,
                'rid' => $rid,
                'status' => $res['status'] ?? 502,
                'headers' => is_array($res['headers'] ?? null) ? $res['headers'] : [],
                'body' => is_string($res['body'] ?? null) ? $res['body'] : '',
            ]);
            break;
        }

        // ---------------------------------------------------------------
        // Del daemon local hacia su browser
        // ---------------------------------------------------------------
        case 'push': {
            $body = relayReadJson();
            $token = relayCurrentToken() ?: (is_string($body['token'] ?? null) ? $body['token'] : null);
            if ($token === null || relayValidateToken($token) === false) {
                relayJson(['ok' => false, 'error' => 'sin token o invalido'], 401);
                break;
            }
            $rid = (string) ($body['rid'] ?? '');
            $chunks = is_array($body['chunks'] ?? null) ? $body['chunks'] : [];
            if ($rid === '' || $chunks === []) {
                relayJson(['ok' => false, 'error' => 'falta rid o chunks'], 400);
                break;
            }
            $seq = -100;
            foreach ($chunks as $chunk) {
                if (!is_array($chunk)) {
                    continue;
                }
                $kind = array_key_exists('ev', $chunk) ? 'chunk' : 'res';
                // seq = -1 marca la respuesta final (la que espera a=send).
                $seq = ($kind === 'res') ? -1 : (max($seq + 1, (int) $chunk['seq']));
                relayInsert($token, $rid, $kind, $seq, json_encode($chunk, JSON_UNESCAPED_SLASHES));
            }
            relayJson(['ok' => true]);
            break;
        }

        case 'stream': {
            // Browser: SSE del mailbox para un rid. Reproduce desde ?from= y
            // sigue en vivo hasta el deadline de PHP; el cliente reconecta
            // con el cursor (streamSse ya sabe hacerlo).
            $token = relayCurrentToken();
            if ($token === null) {
                relayJson(['ok' => false, 'error' => 'sin token o invalido'], 401);
                break;
            }
            $rid = is_string($_GET['rid'] ?? null) ? $_GET['rid'] : '';
            $from = max(0, (int) ($_GET['from'] ?? 0));
            if ($rid === '') {
                relayJson(['ok' => false, 'error' => 'falta rid'], 400);
                break;
            }
            relaySseHeaders();
            $read = relayDb()->prepare(
                "SELECT id, payload FROM events WHERE token = :token AND rid = :rid AND id > :from ORDER BY id LIMIT 64"
            );
            $deadline = microtime(true) + MAX_WAIT_STREAM;
            $lastPing = microtime(true);
            $done = false;
            while (!$done) {
                $read->execute([':token' => $token, ':rid' => $rid, ':from' => $from]);
                foreach ($read->fetchAll(PDO::FETCH_ASSOC) as $row) {
                    $from = (int) $row['id'];
                    $payload = json_decode((string) $row['payload'], true);
                    $kind = array_key_exists('ev', $payload) ? 'chunk' : 'meta';
                    if (!empty($payload['done'])) {
                        $done = true;
                    }
                    $event = ($kind === 'chunk') ? 'chunk' : 'meta';
                    relaySseFrame($event, json_encode(['payload' => $payload], JSON_UNESCAPED_SLASHES), $from);
                }
                if (microtime(true) - $lastPing >= 12) {
                    $lastPing = microtime(true);
                    echo ": ping\n\n";
                    flush();
                }
                if (connection_aborted() !== 0) {
                    return;
                }
                if ($done || microtime(true) >= $deadline) {
                    break;
                }
                usleep(300000);
            }
            break;
        }

        default:
            relayJson(['ok' => false, 'error' => "accion desconocida: {$action}"], 404);
    }
} catch (Throwable $error) {
    relayJson(['ok' => false, 'error' => 'relay: ' . $error->getMessage()], 500);
}
