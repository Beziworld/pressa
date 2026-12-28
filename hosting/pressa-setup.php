<?php
/**
 * Checks a hosting and puts Pressa on it. Copy this one file to the web folder and open it in a
 * browser. It changes nothing until the button is pressed, and removes itself when it is done.
 *
 * The package comes from the official releases. Its signature is checked with the key below, so a
 * damaged or replaced package is refused.
 */

// A function blocked by the hosting ends PHP 8 with an error, and the owner would see an empty page.
set_exception_handler(function ($error) {
    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><meta charset="utf-8"><title>Pressa</title><h1>' . say('Hosting blokuje potrzebną funkcję', 'The hosting blocks a required function') . '</h1><p>' . say('Prześlij ten komunikat dostawcy hostingu:', 'Send this message to the provider of the hosting:') . '</p><pre>' . safe($error->getMessage()) . '</pre>';
});
error_reporting(E_ALL);
optional('ini_set', 'display_errors', '0');
optional('set_time_limit', 600);

const RELEASES = 'https://api.github.com/repos/Beziworld/pressa/releases?per_page=30';
const PUBLIC_KEY = '@@KEY@@';
const NEED_SPACE = 400;

function polish()
{
    return stripos(isset($_SERVER['HTTP_ACCEPT_LANGUAGE']) ? $_SERVER['HTTP_ACCEPT_LANGUAGE'] : '', 'pl') !== false;
}
function say($polish, $english)
{
    return polish() ? $polish : $english;
}
function safe($value)
{
    return htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8');
}
function available($name)
{
    return function_exists($name) && !in_array($name, array_map('trim', explode(',', (string) ini_get('disable_functions'))), true);
}
/** Calls a function that hostings block now and then and that this file can do without. */
function optional($name, ...$values)
{
    return available($name) ? @$name(...$values) : null;
}
function run($command)
{
    foreach (array('proc_open', 'exec', 'shell_exec', 'popen') as $name) {
        if (!available($name)) {
            continue;
        }
        if ($name === 'proc_open') {
            $process = @proc_open($command, array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
            if (is_resource($process)) {
                $output = stream_get_contents($pipes[1]);
                array_map('fclose', $pipes);
                proc_close($process);
                return trim($output);
            }
        } elseif ($name === 'exec') {
            $lines = array();
            @exec($command . ' 2>/dev/null', $lines);
            return trim(implode("\n", $lines));
        } elseif ($name === 'shell_exec') {
            return trim((string) @shell_exec($command . ' 2>/dev/null'));
        } else {
            $handle = @popen($command . ' 2>/dev/null', 'r');
            $output = $handle ? stream_get_contents($handle) : '';
            if ($handle) {
                pclose($handle);
            }
            return trim((string) $output);
        }
    }
    return null;
}
function fetch($url, $target = null)
{
    $curl = curl_init($url);
    $file = $target ? fopen($target, 'wb') : null;
    curl_setopt_array($curl, array(CURLOPT_FOLLOWLOCATION => true, CURLOPT_FAILONERROR => true, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_TIMEOUT => $target ? 500 : 20, CURLOPT_USERAGENT => 'Pressa', CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS) + ($file ? array(CURLOPT_FILE => $file) : array(CURLOPT_RETURNTRANSFER => true)));
    $answer = curl_exec($curl);
    if ($file) {
        fclose($file);
    }
    return $answer;
}

/** Each check: whether it is fine, is only a warning, what it is about and what to do. */
function checks()
{
    $windows = DIRECTORY_SEPARATOR === '\\';
    $list = array();
    $add = function ($good, $must, $label, $value, $help = '') use (&$list) {
        $list[] = array('state' => $good ? 'ok' : ($must ? 'bad' : 'warn'), 'label' => $label, 'value' => $value, 'help' => $good ? '' : $help);
    };
    $add(version_compare(PHP_VERSION, '7.4', '>='), true, 'PHP', PHP_VERSION, say('Wybierz w panelu hostingu PHP 7.4 lub nowsze.', 'Choose PHP 7.4 or newer in the panel of the hosting.'));
    $curl = available('curl_init') && available('curl_exec');
    $add($curl, true, 'curl', $curl ? say('jest', 'present') : (available('curl_init') ? say('zablokowana funkcja curl_exec', 'the function curl_exec is blocked') : say('brak', 'missing')), say('Włącz rozszerzenie curl i jego funkcje w ustawieniach PHP.', 'Enable the curl extension and its functions in the PHP settings.'));
    $signed = function_exists('sodium_crypto_sign_verify_detached') ? 'sodium' : (available('openssl_verify') && PHP_VERSION_ID >= 80400 ? 'openssl' : '');
    $add($signed !== '', true, say('Sprawdzanie podpisów', 'Checking signatures'), $signed !== '' ? $signed : say('brak', 'missing'), say('Włącz rozszerzenie sodium.', 'Enable the sodium extension.'));
    $add(available('gzopen'), true, say('Rozpakowywanie', 'Unpacking'), available('gzopen') ? 'zlib' : say('brak', 'missing'), say('Włącz rozszerzenie zlib albo rozpakuj plik zip z wydania w panelu hostingu.', 'Enable the zlib extension, or unpack the zip from the release in the panel of the hosting.'));
    $add(PHP_INT_SIZE === 8, true, say('System 64-bitowy', '64-bit system'), trim(PHP_OS . ' ' . optional('php_uname', 'm')), say('Ten serwer jest 32-bitowy. Pressa na nim nie ruszy.', 'This server is 32-bit. Pressa will not run on it.'));
    $add(is_writable(__DIR__), true, say('Zapis do katalogu strony', 'Writing to the web folder'), __DIR__, say('Ustaw prawa 755 i właściciela zgodnego z kontem hostingu.', 'Set permissions 755 and the hosting account as the owner.'));
    $free = optional('disk_free_space', __DIR__) ?: false;
    $add($free === false || $free > NEED_SPACE * 1048576, true, say('Wolne miejsce', 'Free space'), $free === false ? say('nieznane', 'unknown') : round($free / 1048576) . ' MB', say('Potrzeba co najmniej 400 MB.', 'At least 400 MB are needed.'));
    $runner = '';
    foreach (array('proc_open', 'popen', 'exec', 'shell_exec', 'system', 'passthru') as $name) {
        if (available($name)) {
            $runner = $name;
            break;
        }
    }
    $add($runner !== '', false, say('Uruchamianie programów', 'Starting programs'), $runner === '' ? say('zablokowane', 'blocked') : $runner, say('Da się obejść: po instalacji strona pokaże jedno zadanie cron do dodania w panelu.', 'There is a way around: after the installation the site shows one cron job to add in the panel.'));
    if ($runner !== '' && !$windows) {
        $libc = run('ldd --version');
        if ($libc !== null && preg_match('/(\d+)\.(\d+)\s*$/m', strtok($libc, "\n"), $match) && stripos($libc, 'musl') === false) {
            $version = $match[1] . '.' . $match[2];
            $add(version_compare($version, '2.28', '>='), true, say('Biblioteki systemu (glibc)', 'System libraries (glibc)'), $version, say('System jest za stary dla Node.js 24. Poproś hosting o nowszy serwer.', 'The system is too old for Node.js 24. Ask the hosting for a newer server.'));
        }
        $node = '';
        foreach (array_merge(array_filter(array_reverse((array) optional('glob', '/opt/alt/alt-nodejs*/root/usr/bin/node'))), array_filter(array_reverse((array) optional('glob', '/opt/cpanel/ea-nodejs*/bin/node'))), array('node')) as $place) {
            $found = run($place . ' -v');
            if ($found !== null && preg_match('/^v(\d+)\./', $found, $match) && (int) $match[1] >= 24) {
                $node = $found;
                break;
            }
        }
        $add(true, false, 'Node.js', $node !== '' ? $node : say('pobierzemy przy pierwszym uruchomieniu', 'fetched at the first start'));
    }
    if ($curl) {
        $online = fetch('https://nodejs.org/dist/index.json') !== false;
        $add($online, false, say('Połączenie z nodejs.org', 'Connection to nodejs.org'), $online ? say('jest', 'present') : say('brak', 'missing'), say('Użyj paczki z Node.js w środku.', 'Use the package that includes Node.js.'));
        $online = fetch(RELEASES) !== false;
        $add($online, false, say('Połączenie z GitHubem', 'Connection to GitHub'), $online ? say('jest', 'present') : say('brak', 'missing'), say('Pobierz paczkę na swój komputer i wgraj ją obok tego pliku.', 'Download the package to your computer and upload it next to this file.'));
    }
    $bases = array_filter(array('mysqli' => 'MariaDB / MySQL', 'pgsql' => 'PostgreSQL'), 'extension_loaded', ARRAY_FILTER_USE_KEY);
    $add(true, false, say('Baza danych', 'Database'), 'SQLite' . ($bases ? ', ' . implode(', ', $bases) : '') . say(' (wybierzesz w instalatorze)', ' (you choose in the installer)'));
    $limit = ini_get('memory_limit');
    $add(true, false, say('Pamięć PHP', 'Memory of PHP'), $limit);
    $add(!file_exists(__DIR__ . '/index.php') && !file_exists(__DIR__ . '/index.html'), false, say('Pusty katalog strony', 'An empty web folder'), file_exists(__DIR__ . '/index.php') || file_exists(__DIR__ . '/index.html') ? say('jest tu już jakaś strona', 'there is a site here already') : say('tak', 'yes'), say('Instalacja zastąpi plik index.php i .htaccess. Obecne schowamy obok, z dopiskiem .before.', 'The installation replaces index.php and .htaccess. The present ones are kept beside, with .before added.'));
    return $list;
}

/** Checks the signature with whichever extension the hosting has. */
function is_signed($file, $signature)
{
    $signature = base64_decode(trim($signature), true);
    $der = base64_decode(PUBLIC_KEY, true);
    if ($signature === false || strlen($signature) !== 64) {
        return false;
    }
    $data = file_get_contents($file);
    if (function_exists('sodium_crypto_sign_verify_detached')) {
        return sodium_crypto_sign_verify_detached($signature, $data, substr($der, -32));
    }
    return PHP_VERSION_ID >= 80400 && openssl_verify($data, $signature, "-----BEGIN PUBLIC KEY-----\n" . PUBLIC_KEY . "\n-----END PUBLIC KEY-----\n", 0) === 1;
}
/** A package lying beside this file is used first, so a server without the internet can be served by hand. */
function package()
{
    foreach (preg_grep('/^pressa-.*\.tar\.gz$/', (array) scandir(__DIR__)) as $name) {
        $file = __DIR__ . '/' . $name;
        if (is_file($file . '.sig') && is_signed($file, (string) file_get_contents($file . '.sig'))) {
            return array($file, '');
        }
        return array('', say('Paczka obok tego pliku nie ma dobrego podpisu. Pobierz ją jeszcze raz razem z plikiem .sig.', 'The package beside this file is not properly signed. Download it once more together with its .sig file.'));
    }
    $releases = json_decode((string) fetch(RELEASES), true);
    foreach (is_array($releases) ? $releases : array() as $release) {
        if (!empty($release['draft']) || !empty($release['prerelease'])) {
            continue;
        }
        $links = array();
        foreach ($release['assets'] as $asset) {
            $links[$asset['name']] = $asset['browser_download_url'];
        }
        foreach ($links as $name => $link) {
            if (!preg_match('/^pressa-[\d.]+\.tar\.gz$/', $name) || !isset($links[$name . '.sig'])) {
                continue;
            }
            $file = __DIR__ . '/' . $name;
            $signature = fetch($links[$name . '.sig']);
            if (fetch($link, $file) === false || !is_signed($file, (string) $signature)) {
                @unlink($file);
                return array('', say('Nie udało się pobrać paczki albo ma zły podpis. Spróbuj jeszcze raz.', 'The package could not be downloaded or its signature is wrong. Try once more.'));
            }
            return array($file, '');
        }
    }
    return array('', say('Nie znaleźliśmy wydania do pobrania.', 'No release to download was found.'));
}
/**
 * Unpacks the package piece by piece. The reader of archives that comes with PHP holds whole files
 * in memory and needs far more of it than the 128 MB most hostings give.
 */
function unpack_to($file, $folder)
{
    $source = gzopen($file, 'rb');
    $text = function ($block, $from, $length) {
        return explode("\0", substr($block, $from, $length), 2)[0];
    };
    // One reading may give less than was asked for, also in the middle of the file.
    $read = function ($length) use ($source) {
        for ($data = ''; strlen($data) < $length; $data .= $part) {
            $part = (string) gzread($source, $length - strlen($data));
            if ($part === '') {
                break;
            }
        }
        return $data;
    };
    $ended = false;
    while ($source && strlen($block = $read(512)) === 512) {
        $name = $text($block, 0, 100);
        if ($name === '') {
            $ended = true;
            break;
        }
        $name = ltrim($text($block, 345, 155) . '/' . $name, '/');
        $size = (int) octdec(trim($text($block, 124, 12)));
        $path = $folder . '/' . $name;
        if (in_array('..', explode('/', $name), true) || (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0755, true)) || !($target = @fopen($path, 'wb'))) {
            throw new RuntimeException($name);
        }
        for ($left = $size; $left > 0; $left -= strlen($part)) {
            $part = $read(min($left, 262144));
            if ($part === '' || fwrite($target, $part) !== strlen($part)) {
                throw new RuntimeException($name);
            }
        }
        fclose($target);
        if ($size % 512) {
            $read(512 - $size % 512);
        }
    }
    if (!$ended) {
        throw new RuntimeException(basename($file));
    }
    gzclose($source);
}
function install()
{
    list($file, $problem) = package();
    if ($file === '') {
        return $problem;
    }
    foreach (array('index.php', '.htaccess', '.user.ini') as $name) {
        if (is_file(__DIR__ . '/' . $name)) {
            @rename(__DIR__ . '/' . $name, __DIR__ . '/' . $name . '.before');
        }
    }
    try {
        unpack_to($file, __DIR__);
    } catch (Exception $exception) {
        // What was here before works again.
        foreach (array('index.php', '.htaccess', '.user.ini') as $name) {
            @unlink(__DIR__ . '/' . $name);
            if (is_file(__DIR__ . '/' . $name . '.before')) {
                @rename(__DIR__ . '/' . $name . '.before', __DIR__ . '/' . $name);
            }
        }
        return say('Nie udało się rozpakować paczki: ', 'The package could not be unpacked: ') . $exception->getMessage();
    }
    if (!is_file(__DIR__ . '/pressa-app/server.mjs')) {
        return say('Paczka jest niepełna.', 'The package is incomplete.');
    }
    @unlink($file);
    @unlink($file . '.sig');
    @unlink(__FILE__);
    header('Location: ./');
    exit;
}

$list = checks();
$blocked = array_filter($list, function ($item) {
    return $item['state'] === 'bad';
});
$error = '';
// Only somebody who has opened this page can press its button.
$token = hash('sha256', __FILE__ . filemtime(__FILE__) . optional('php_uname') . (isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : ''));
if ($_SERVER['REQUEST_METHOD'] === 'POST' && !$blocked) {
    $error = hash_equals($token, isset($_POST['token']) ? (string) $_POST['token'] : '') ? install() : say('Odśwież stronę i spróbuj jeszcze raz.', 'Refresh the page and try once more.');
}
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');
$marks = array('ok' => '✓', 'warn' => '!', 'bad' => '✕');
?>
<!doctype html>
<html lang="<?= polish() ? 'pl' : 'en' ?>">
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title><?= say('Sprawdzenie hostingu', 'Check of the hosting') ?> - Pressa</title>
<style>body{margin:0;padding:24px;font:16px/1.55 system-ui,sans-serif;color:#141a2b;background:#f4f5f8}main{max-width:760px;margin:auto;padding:32px clamp(18px,4vw,40px);background:#fff;border:1px solid #dfe2ea;border-radius:10px}h1{margin:0 0 6px;font-size:26px}ul{margin:22px 0;padding:0;list-style:none}li{display:grid;grid-template-columns:28px minmax(0,1fr) minmax(0,1.2fr);gap:4px 10px;padding:11px 0;border-top:1px solid #e8eaf0}li span{overflow-wrap:anywhere}li small{grid-column:2/-1;color:#5a6172}.ok b{color:#0a7a4b}.warn b{color:#9a6200}.bad b{color:#b3261e}button{padding:12px 22px;border:0;border-radius:8px;background:#1f45d8;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer}.note{padding:12px 16px;border-radius:8px;background:#fdecea;color:#8c1d18}</style>
<main>
<h1><?= say('Czy Pressa ruszy na tym hostingu?', 'Will Pressa run on this hosting?') ?></h1>
<p><?= $blocked ? say('Jeszcze nie. Popraw punkty z krzyżykiem i odśwież stronę.', 'Not yet. Correct the points with a cross and refresh the page.') : say('Tak. Naciśnij przycisk, a pobierzemy Pressę i otworzymy instalator.', 'Yes. Press the button to fetch Pressa and open the installer.') ?></p>
<?php if ($error !== '') { ?><p class="note"><?= safe($error) ?></p><?php } ?>
<ul><?php foreach ($list as $item) { ?><li class="<?= $item['state'] ?>"><b><?= $marks[$item['state']] ?></b><span><?= safe($item['label']) ?></span><span><?= safe($item['value']) ?></span><?php if ($item['help'] !== '') { ?><small><?= safe($item['help']) ?></small><?php } ?></li><?php } ?></ul>
<?php if (!$blocked) { ?><form method="post"><input type="hidden" name="token" value="<?= safe($token) ?>"><button><?= say('Zainstaluj Pressę', 'Install Pressa') ?></button></form><?php } ?>
</main></html>
