<?php
/**
 * Runs Pressa on an ordinary PHP hosting.
 *
 * Pressa is a Node.js application. This file finds Node.js or downloads the official build,
 * keeps the application running in the background and passes every request to it.
 * Settings are kept in pressa-app/config.php, which is created on the first visit.
 */

// A function blocked by the hosting ends PHP 8 with an error, and the visitor would see an empty page.
set_exception_handler('stop_with_error');
error_reporting(E_ALL);
foreach (array('display_errors' => '0', 'zlib.output_compression' => '0', 'default_mimetype' => '') as $name => $value) {
    optional('ini_set', $name, $value);
}
optional('header_remove', 'X-Powered-By');
optional('set_time_limit', 300);

const HOME = __DIR__ . '/pressa-app';
const NODE_MIN = 24;
const HOP_BY_HOP = array('connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-connection', 'expect');
$windows = DIRECTORY_SEPARATOR === '\\';

/** Shows a page for the owner of the site and stops. */
function stop_with($title, $text, $detail = '', $status = 503)
{
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('Retry-After: 30');
    $safe = function ($value) { return htmlspecialchars((string) $value, ENT_QUOTES, 'UTF-8'); };
    echo '<!doctype html><html lang="' . (polish() ? 'pl' : 'en') . '"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>' . $safe($title) . '</title>'
        . '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;color:#141a2b;background:#f4f5f8}main{max-width:620px;margin:24px;padding:36px 40px;background:#fff;border:1px solid #dfe2ea;border-radius:10px}h1{margin:0 0 10px;font-size:25px;line-height:1.25}p{margin:0}pre{margin:18px 0 0;padding:14px;overflow:auto;font-size:13px;background:#f4f5f8;border-radius:6px;white-space:pre-wrap}</style>'
        . '<main><h1>' . $safe($title) . '</h1><p>' . $safe($text) . '</p>' . ($detail === '' ? '' : '<pre>' . $safe($detail) . '</pre>') . '</main></html>';
    exit;
}
/** Says what is missing when something ended this file half way. */
function stop_with_error($error)
{
    optional('error_log', 'Pressa: ' . $error);
    if (headers_sent()) {
        exit;
    }
    // Other messages may hold paths of the server, which are not for visitors.
    $missing = preg_match('/undefined function (\w+)/', $error->getMessage(), $match) ? $match[1] : '';
    $missing === ''
        ? stop_with(say('Pressa nie może się uruchomić', 'Pressa cannot start'), say('Szczegóły są w dzienniku błędów PHP w panelu hostingu.', 'The details are in the error log of PHP in the panel of the hosting.'), get_class($error))
        : stop_blocked($missing);
}
function stop_blocked($name)
{
    stop_with(say('Hosting blokuje potrzebną funkcję', 'The hosting blocks a required function'), strpos($name, 'curl') === 0 ? say('Włącz rozszerzenie PHP curl i jego funkcje albo poproś o to dostawcę hostingu.', 'Enable the curl extension of PHP with its functions, or ask the provider of the hosting to do it.') : say('Poproś dostawcę hostingu o odblokowanie tej funkcji PHP albo usuń ją z ustawienia disable_functions.', 'Ask the provider of the hosting to allow this function of PHP, or remove it from the setting disable_functions.'), $name);
}
function polish()
{
    return stripos(isset($_SERVER['HTTP_ACCEPT_LANGUAGE']) ? $_SERVER['HTTP_ACCEPT_LANGUAGE'] : '', 'pl') !== false;
}
function say($polish, $english)
{
    return polish() ? $polish : $english;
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
/** One word of a command. The function of PHP for it is often blocked, and it drops letters such as "ż" from paths. */
function quoted($text)
{
    global $windows;
    return $windows ? escapeshellarg($text) : "'" . str_replace("'", "'\\''", $text) . "'";
}

/** Uploads and the database stay out of reach of the web server whenever the account allows it. */
function data_dir()
{
    $name = 'pressa-data-' . bin2hex(random_bytes(6));
    $parts = explode('/', str_replace('\\', '/', __DIR__));
    $parent = dirname(__DIR__);
    foreach ($parts as $index => $part) {
        if ($index > 0 && in_array(strtolower($part), array('public_html', 'htdocs', 'httpdocs', 'www', 'html', 'web'), true)) {
            $parent = implode('/', array_slice($parts, 0, $index));
            break;
        }
    }
    $outside = rtrim($parent, '/') . '/' . $name;
    if (@mkdir($outside, 0700)) {
        return $outside;
    }
    $inside = HOME . '/' . $name;
    if (!@mkdir($inside, 0700, true)) {
        stop_with(say('Brak prawa zapisu', 'No permission to write'), say('Pressa nie może utworzyć katalogu na dane. Ustaw prawa 755 dla katalogu z plikami i właściciela zgodnego z kontem hostingu.', 'Pressa cannot create its data folder. Set permissions 755 on the folder with the files and make the hosting account its owner.'), HOME);
    }
    file_put_contents($inside . '/.htaccess', "Require all denied\n");
    return $inside;
}

function save_config($config)
{
    $file = HOME . '/config.php';
    $draft = $file . '.' . bin2hex(random_bytes(4));
    $mask = optional('umask', 0077);
    $written = @file_put_contents($draft, "<?php\n\nreturn " . var_export($config, true) . ";\n");
    optional('umask', $mask);
    if ($written === false || !@rename($draft, $file)) {
        stop_with(say('Brak prawa zapisu', 'No permission to write'), say('Pressa nie może zapisać pliku konfiguracji.', 'Pressa cannot save its configuration file.'), $file);
    }
    optional('chmod', $file, 0600);
    optional('opcache_invalidate', $file, true);
}

/**
 * The first function the hosting allows for starting programs. Shared hostings often block
 * proc_open while leaving one of the others available; an empty string means none is left.
 */
function runner()
{
    foreach (array('proc_open', 'popen', 'exec', 'shell_exec', 'system', 'passthru') as $name) {
        if (available($name)) {
            return $name;
        }
    }
    return '';
}

/** Runs a program and returns its exit code with everything it printed. */
function execute($command)
{
    $runner = runner();
    if ($runner === 'proc_open') {
        $process = @proc_open($command, array(1 => array('pipe', 'w'), 2 => array('pipe', 'w')), $pipes);
        if (!is_resource($process)) {
            return array(127, '');
        }
        $output = stream_get_contents($pipes[1]) . stream_get_contents($pipes[2]);
        array_map('fclose', $pipes);
        return array(proc_close($process), trim($output));
    }
    $code = 127;
    $output = '';
    if ($runner === 'popen') {
        $handle = @popen($command . ' 2>&1', 'r');
        if ($handle) {
            $output = (string) stream_get_contents($handle);
            $code = pclose($handle);
        }
    } elseif ($runner === 'exec') {
        $lines = array();
        @exec($command . ' 2>&1', $lines, $code);
        $output = implode("\n", $lines);
    } elseif ($runner === 'shell_exec') {
        $output = (string) @shell_exec($command . ' 2>&1; echo "~exit=$?"');
        if (preg_match('/~exit=(\d+)\s*$/', $output, $match)) {
            $code = (int) $match[1];
            $output = substr($output, 0, -strlen($match[0]));
        }
    } elseif ($runner !== '') {
        ob_start();
        @$runner($command . ' 2>&1', $code);
        $output = (string) ob_get_clean();
    }
    return array((int) $code, trim($output));
}
function node_works($file)
{
    list($code, $output) = execute(quoted($file) . ' -v');
    return $code === 0 && preg_match('/^v(\d+)\./', $output, $match) && (int) $match[1] >= NODE_MIN;
}

function find_node($data)
{
    global $windows;
    $own = $data . ($windows ? '/node/node.exe' : '/node/bin/node');
    // A package for servers without the internet carries its own copy.
    $packed = HOME . ($windows ? '/node/node.exe' : '/node/bin/node');
    if (is_file($packed)) {
        optional('chmod', $packed, 0755);
        if (node_works($packed)) {
            return $packed;
        }
    }
    $places = array_merge(array($own), array_reverse((array) optional('glob', '/opt/alt/alt-nodejs*/root/usr/bin/node')), array_reverse((array) optional('glob', '/opt/cpanel/ea-nodejs*/bin/node')), array('/usr/local/bin/node', '/usr/bin/node', 'node'));
    foreach (array_filter($places) as $place) {
        if (node_works($place)) {
            return $place;
        }
    }
    download_node($data);
    if (node_works($own)) {
        return $own;
    }
    list(, $output) = execute(quoted($own) . ' -v');
    stop_with(say('Node.js nie działa na tym serwerze', 'Node.js does not run on this server'), say('System hostingu jest za stary albo blokuje uruchamianie programów. Poproś dostawcę o włączenie Node.js 24 lub nowszego.', 'The system of the hosting is too old or does not allow programs to run. Ask the provider to enable Node.js 24 or newer.'), $output);
}

function download_node($data)
{
    $problem = '';
    if (!fetch_node($data, $problem)) {
        stop_with(say('Nie udało się pobrać Node.js', 'Node.js could not be downloaded'), say('Odśwież stronę, aby spróbować ponownie, albo włącz Node.js 24 lub nowszy w panelu hostingu. Bez dostępu do internetu użyj paczki z Node.js w środku.', 'Refresh the page to try again, or enable Node.js 24 or newer in the panel of the hosting. Without access to the internet use the package that includes Node.js.'), $problem);
    }
}
/** Fetches the build of Node.js named in the package and checks it against the digest stored there. */
function fetch_node($data, &$problem = '')
{
    global $windows;
    $builds = json_decode((string) file_get_contents(HOME . '/node.json'), true);
    $key = ($windows ? 'win' : strtolower(PHP_OS_FAMILY === 'Darwin' ? 'darwin' : 'linux')) . '-' . (preg_match('/aarch64|arm64/i', optional('php_uname', 'm') ?: execute('uname -m')[1]) ? 'arm64' : 'x64');
    if (!isset($builds['files'][$key])) {
        $problem = $key;
        return false;
    }
    list($name, $digest) = $builds['files'][$key];
    $archive = $data . '/' . $name;
    $target = fopen($archive, 'wb');
    $curl = curl_init($builds['url'] . $name);
    curl_setopt_array($curl, array(CURLOPT_FILE => $target, CURLOPT_FOLLOWLOCATION => true, CURLOPT_FAILONERROR => true, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_TIMEOUT => 240));
    $done = curl_exec($curl);
    $problem = curl_error($curl);
    fclose($target);
    if (!$done || !hash_equals($digest, (string) hash_file('sha256', $archive))) {
        @unlink($archive);
        return false;
    }
    $folder = preg_replace('/\.(tar\.gz|zip)$/', '', $name);
    $file = $folder . ($windows ? '/node.exe' : '/bin/node');
    list($code, $output) = execute(($windows ? 'tar -xf ' : 'tar -xzf ') . quoted($archive) . ' -C ' . quoted($data) . ' ' . quoted($file));
    if ($code !== 0) {
        try {
            (new PharData($archive))->extractTo($data, $file, true);
        } catch (Exception $exception) {
            $problem = $output . "\n" . $exception->getMessage();
            return false;
        }
    }
    @unlink($archive);
    @rename($data . '/' . $folder, $data . '/node');
    optional('chmod', $data . '/node/bin/node', 0755);
    return true;
}

/** Whether the copy of Node.js fetched by this file is older than the one named in the package. */
function node_outdated($config)
{
    global $windows;
    $own = $config['data'] . ($windows ? '/node/node.exe' : '/node/bin/node');
    if ($config['node'] !== $own || !is_file(HOME . '/node.json')) {
        return false;
    }
    $builds = json_decode((string) file_get_contents(HOME . '/node.json'), true);
    list(, $output) = execute(quoted($own) . ' -v');
    return isset($builds['url']) && preg_match('#/v([\d.]+)/#', $builds['url'], $wanted) && preg_match('/^v([\d.]+)/', $output, $present) && version_compare($present[1], $wanted[1], '<');
}
/** Puts the newer Node.js in place of the older one, which comes back when the new one does not run. */
function renew_node($config)
{
    $folder = $config['data'] . '/node';
    $aside = $config['data'] . '/node-before';
    remove_tree($aside);
    if (!@rename($folder, $aside)) {
        return;
    }
    if (!fetch_node($config['data']) || !node_works($config['node'])) {
        remove_tree($folder);
        @rename($aside, $folder);
        return;
    }
    remove_tree($aside);
}
function remove_tree($folder)
{
    if (is_link($folder) || !is_dir($folder)) {
        return;
    }
    foreach (array_diff((array) scandir($folder), array('.', '..')) as $name) {
        $path = $folder . '/' . $name;
        is_dir($path) && !is_link($path) ? remove_tree($path) : @unlink($path);
    }
    @rmdir($folder);
}

function configuration()
{
    $file = HOME . '/config.php';
    $config = is_file($file) ? include $file : null;
    if (is_array($config) && is_dir($config['data'])) {
        return $config;
    }
    if (is_array($config)) {
        stop_with(say('Brakuje katalogu z danymi', 'The data folder is missing'), say('Popraw ścieżkę „data” w pliku pressa-app/config.php. Po przeniesieniu witryny wskaż w nim nowe położenie katalogu.', 'Correct the “data” path in pressa-app/config.php. After moving the site, set the new location of the folder there.'), $config['data']);
    }
    $data = data_dir();
    $config = array('data' => $data, 'node' => '', 'secret' => bin2hex(random_bytes(24)), 'port' => 0, 'memory' => 384, 'env' => array());
    save_config($config);
    return $config;
}

/** Starts the application, unless another visitor is already doing it. */
function start(&$config)
{
    global $windows;
    foreach (array('curl_init', 'curl_exec', 'curl_setopt_array', 'curl_getinfo', 'fopen', 'flock', 'usleep') as $name) {
        if (!available($name)) {
            stop_blocked($name);
        }
    }
    if (runner() === '' || ($windows && runner() !== 'proc_open')) {
        keep_alive_page();
    }
    $lock = fopen($config['data'] . '/start.lock', 'c');
    if (!$lock) {
        stop_with(say('Brak prawa zapisu', 'No permission to write'), $config['data']);
    }
    // One visitor starts the application, and the others see a page that opens the site by itself.
    if (!flock($lock, LOCK_EX | (PHP_SAPI === 'cli' ? 0 : LOCK_NB))) {
        starting_page();
    }
    optional('opcache_invalidate', HOME . '/config.php', true);
    $config = include HOME . '/config.php';
    if (!answers($config)) {
        if ($config['node'] === '' || !node_works($config['node'])) {
            $config['node'] = find_node($config['data']);
        }
        if (node_outdated($config)) {
            renew_node($config);
        }
        if ($windows) {
            $free = stream_socket_server('tcp://127.0.0.1:0');
            $config['port'] = (int) substr(strrchr(stream_socket_get_name($free, false), ':'), 1);
            fclose($free);
        }
        save_config($config);
        $error = launch($config);
        // A version that does not start gives way to the previous one.
        if ($error !== null && is_file(HOME . '/updated') && is_dir(HOME . '/previous')) {
            @rename(HOME . '/app', HOME . '/failed-' . time());
            @rename(HOME . '/previous', HOME . '/app');
            // The nightly task leaves a version alone when it did not start here.
            @copy(HOME . '/version.json', HOME . '/refused.json');
            // The files that start the application have to match it.
            foreach (['server.mjs', 'node.json', 'version.json', 'files.json', 'files.json.sig'] as $name) {
                if (is_file(HOME . '/app/launcher/' . $name)) {
                    @copy(HOME . '/app/launcher/' . $name, HOME . '/' . $name);
                } elseif (strpos($name, 'files.json') === 0) {
                    @unlink(HOME . '/' . $name);
                }
            }
            @unlink(HOME . '/updated');
            $error = launch($config);
        }
        if ($error === null) {
            // The version has proved itself, so a slow start in the future does not bring back the previous one.
            @unlink(HOME . '/updated');
        }
        if ($error !== null) {
            stop_with(say('Pressa nie uruchomiła się', 'Pressa did not start'), say('Szczegóły są w pliku pressa.log w katalogu danych. Odśwież stronę, aby spróbować ponownie.', 'The details are in the file pressa.log in the data folder. Refresh the page to try again.'));
        }
    }
    flock($lock, LOCK_UN);
    fclose($lock);
}

/** For visitors who come while the application is starting. A page of the owner may take its place. */
function starting_page()
{
    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('Retry-After: 5');
    $own = HOME . '/starting.html';
    if (is_file($own)) {
        readfile($own);
        exit;
    }
    header('Refresh: 3');
    stop_with(say('Zaraz wracamy', 'We will be right back'), say('Strona właśnie się uruchamia. Otworzy się sama za kilka sekund.', 'The site is starting. It will open by itself in a few seconds.'));
}

/** Returns null once the application answers. */
function launch($config)
{
    global $windows;
    $log = $config['data'] . '/pressa.log';
    if (is_file($log) && filesize($log) > 5 * 1048576) {
        @rename($log, $log . '.1');
    }
    $env = array_merge(array(
        'PATH' => getenv('PATH') ?: '/usr/local/bin:/usr/bin:/bin', 'HOME' => $config['data'], 'NODE_ENV' => 'production', 'DATA_DIR' => $config['data'], 'TRUST_PROXY' => '1',
        'PRESSA_HOME' => HOME, 'PRESSA_SECRET' => $config['secret'], 'PRESSA_PHP' => PHP_VERSION, 'PRESSA_PHP_POST' => (string) ini_get('post_max_size'), 'PRESSA_PHP_FILE' => (string) ini_get('upload_max_filesize'), 'PRESSA_LISTEN' => $windows ? (string) $config['port'] : socket_file($config),
    ), $windows ? array('SystemRoot' => getenv('SystemRoot'), 'TEMP' => temporary()) : array(), $config['env']);
    // Little memory: fewer threads, and what they have used goes back to the system at once.
    $small = (int) $config['memory'] <= 160;
    if ($small) {
        $env += array('UV_THREADPOOL_SIZE' => '2', 'MALLOC_ARENA_MAX' => '1', 'MALLOC_MMAP_THRESHOLD_' => '65536', 'MALLOC_TRIM_THRESHOLD_' => '65536');
    }
    $ended = $config['data'] . '/ended';
    @unlink($ended);
    $node = quoted($config['node']) . ' --max-old-space-size=' . (int) $config['memory'] . ($small ? ' --max-semi-space-size=2 --optimize-for-size' : '') . ' ' . quoted(HOME . '/server.mjs');
    if (runner() !== 'proc_open') {
        // Every account of the server can read commands of others, so the variables wait in a private file, which the shell reads and removes.
        $variables = '';
        foreach ($env as $name => $value) {
            if (preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $name)) {
                $variables .= 'export ' . $name . "='" . str_replace("'", "'\\''", (string) $value) . "'\n";
            }
        }
        // One is left behind only when a start was killed half way.
        foreach ((array) optional('glob', $config['data'] . '/start-' . str_repeat('[0-9a-f]', 16) . '.env') as $left) {
            @unlink($left);
        }
        $private = $config['data'] . '/start-' . bin2hex(random_bytes(8)) . '.env';
        $mask = optional('umask', 0077);
        $written = @file_put_contents($private, $variables);
        optional('umask', $mask);
        if ($written !== strlen($variables)) {
            @unlink($private);
            stop_with(say('Brak prawa zapisu', 'No permission to write'), $config['data']);
        }
        $setsid = execute('command -v setsid');
        execute('cd ' . quoted(HOME) . ' && (. ' . quoted($private) . '; rm -f ' . quoted($private) . '; ' . ($setsid[0] === 0 ? 'setsid ' : 'nohup ') . $node . ' >> ' . quoted($log) . ' 2>&1; touch ' . quoted($ended) . ') < /dev/null > /dev/null 2>&1 &');
        $process = null;
    } elseif ($windows) {
        $process = proc_open('start "" /B ' . $node . ' >> ' . quoted($log) . ' 2>&1', array(array('file', 'NUL', 'r'), array('file', 'NUL', 'w'), array('file', 'NUL', 'w')), $pipes, HOME, $env);
    } else {
        $setsid = execute('command -v setsid');
        // The shell opens /dev/null, because PHP may not do it when open_basedir keeps it in the folder of the site.
        $process = proc_open('(' . ($setsid[0] === 0 ? 'setsid ' : 'nohup ') . $node . ' >> ' . quoted($log) . ' 2>&1; touch ' . quoted($ended) . ') < /dev/null > /dev/null 2>&1 &', array(), $pipes, HOME, $env);
    }
    if (is_resource($process)) {
        proc_close($process);
    }
    for ($attempt = 0; $attempt < 100; $attempt++) {
        usleep(200000);
        if (answers($config)) {
            return null;
        }
        clearstatcache();
        if (is_file($ended)) {
            return 'ended';
        }
    }
    return 'timeout';
}

/**
 * Shown when PHP may not start programs at all. The task scheduler of the hosting panel then
 * runs this file every minute from the command line, where such limits rarely apply, and the
 * page opens by itself as soon as the application answers.
 */
function keep_alive_page()
{
    header('Refresh: 20');
    $command = '/usr/local/bin/php -q ' . __FILE__ . ' keep-alive > /dev/null 2>&1';
    stop_with(
        say('Jeszcze jeden krok: zadanie cron', 'One more step: a cron job'),
        say('Ten hosting nie pozwala stronom PHP uruchamiać programów. W panelu hostingu otwórz „Zadania cron” (Cron Jobs), dodaj zadanie wykonywane co minutę z poleceniem podanym niżej i wróć tutaj. Strona sama się odświeży. Jeśli polecenie php ma u Ciebie inną ścieżkę, panel zwykle ją podpowiada. Gdy panel ma ekran „Node.js”, możesz zamiast tego dodać tam aplikację z plikiem startowym pressa-app/server.mjs.', 'This hosting does not let PHP pages start programs. In the panel of the hosting open “Cron Jobs”, add a job that runs every minute with the command below and come back here. The page refreshes by itself. If php has a different path on your account, the panel usually shows it. If the panel has a “Node.js” screen, you can add an application with the startup file pressa-app/server.mjs there instead.'),
        "* * * * * " . $command
    );
}

function temporary()
{
    return optional('sys_get_temp_dir') ?: '/tmp';
}
/** The path of a socket has a limit of about a hundred characters. */
function socket_file($config)
{
    $file = $config['data'] . '/pressa.sock';
    if (strlen($file) < 100) {
        return $file;
    }
    // Other accounts share the temporary folder, so the socket needs a private one inside of it.
    $folder = temporary() . '/pressa-' . substr(hash('sha256', $config['secret']), 0, 24);
    @mkdir($folder, 0700);
    clearstatcache();
    if (is_link($folder) || !is_dir($folder) || fileowner($folder) !== fileowner($config['data']) || (fileperms($folder) & 077) !== 0) {
        stop_with(say('Pressa nie może się uruchomić', 'Pressa cannot start'), say('Folder tymczasowy serwera jest zajęty przez inne konto.', 'Another account has taken the temporary folder of the server.'), $folder);
    }
    return $folder . '/s.sock';
}
function connect($path, $config)
{
    global $windows;
    $curl = curl_init(($windows ? 'http://127.0.0.1:' . $config['port'] : 'http://localhost') . $path);
    curl_setopt_array($curl, array(CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_PROXY => '', CURLOPT_PATH_AS_IS => true) + ($windows ? array() : array(CURLOPT_UNIX_SOCKET_PATH => socket_file($config))));
    return $curl;
}
function answers($config)
{
    $curl = connect('/', $config);
    curl_setopt_array($curl, array(CURLOPT_HTTPHEADER => array('X-Pressa-Secret: ' . $config['secret'], 'X-Pressa-Ping: 1'), CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 5));
    curl_exec($curl);
    return curl_getinfo($curl, CURLINFO_HTTP_CODE) === 204;
}

/** The folder of the site, such as /blog, when the files are not in the root of the domain. */
function folder()
{
    $folder = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');
    return preg_match('#^(/[\w.~-]+)+$#', $folder) ? $folder : '';
}

function request_headers($config)
{
    $headers = array();
    foreach ($_SERVER as $name => $value) {
        $header = strpos($name, 'HTTP_') === 0 ? substr($name, 5) : ($name === 'CONTENT_TYPE' ? $name : '');
        $header = strtolower(str_replace('_', '-', $header));
        if ($header !== '' && $value !== '' && !in_array($header, HOP_BY_HOP, true) && !preg_match('/^(x-forwarded-|forwarded$|x-pressa-secret|x-pressa-ping|x-pressa-base|content-length|proxy$)/', $header)) {
            $headers[$header] = $header . ': ' . $value;
        }
    }
    if (!isset($headers['authorization']) && !empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $headers['authorization'] = 'authorization: ' . $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
    // Servers that end the encryption in front of PHP announce it in a header.
    $secure = (!empty($_SERVER['HTTPS']) && strtolower($_SERVER['HTTPS']) !== 'off') || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');
    $headers['x-forwarded-for'] = 'x-forwarded-for: ' . $_SERVER['REMOTE_ADDR'];
    $headers['x-forwarded-proto'] = 'x-forwarded-proto: ' . ($secure ? 'https' : 'http');
    $headers['x-pressa-secret'] = 'x-pressa-secret: ' . $config['secret'];
    if (folder() !== '') {
        $headers['x-pressa-base'] = 'x-pressa-base: ' . folder();
    }
    $headers['expect'] = 'expect:';
    return $headers;
}

/** Builds the fields again when PHP has already read a form with files. */
function form_fields($values, $prefix = '')
{
    $fields = array();
    foreach ($values as $name => $value) {
        $key = $prefix === '' ? $name : $prefix . '[' . $name . ']';
        $fields += is_array($value) ? form_fields($value, $key) : array($key => $value);
    }
    return $fields;
}
function form_files()
{
    $fields = array();
    foreach ($_FILES as $name => $file) {
        $names = form_fields(array($name => $file['name']));
        $paths = form_fields(array($name => $file['tmp_name']));
        $types = form_fields(array($name => $file['type']));
        foreach ($paths as $key => $path) {
            if ($path !== '' && is_uploaded_file($path)) {
                $fields[$key] = new CURLFile($path, $types[$key], $names[$key]);
            }
        }
    }
    return $fields;
}

/** Passes the request on and streams the answer. Returns false when the application is not running. */
function forward($config)
{
    $method = $_SERVER['REQUEST_METHOD'];
    $length = isset($_SERVER['CONTENT_LENGTH']) ? (int) $_SERVER['CONTENT_LENGTH'] : 0;
    $headers = request_headers($config);
    $curl = connect($_SERVER['REQUEST_URI'], $config);
    $options = array(CURLOPT_CUSTOMREQUEST => $method, CURLOPT_TIMEOUT => 280);
    if ($method === 'HEAD') {
        $options[CURLOPT_NOBODY] = true;
    } elseif ($length > 0) {
        // PHP may have read a form with files before the settings of this folder applied, so its variables decide.
        $fields = stripos((string) $_SERVER['CONTENT_TYPE'], 'multipart/form-data') === 0 ? form_fields($_POST) + form_files() : array();
        if ($fields) {
            unset($headers['content-type']);
            $options[CURLOPT_POSTFIELDS] = $fields;
        } else {
            $body = fopen('php://temp/maxmemory:4194304', 'w+b');
            if (stream_copy_to_stream(fopen('php://input', 'rb'), $body) !== $length) {
                stop_with(say('Plik jest za duży', 'The file is too large'), say('Hosting przyjmuje mniejsze pliki. Zwiększ post_max_size i upload_max_filesize w ustawieniach PHP.', 'The hosting accepts smaller files. Raise post_max_size and upload_max_filesize in the PHP settings.'), '', 413);
            }
            rewind($body);
            $options += array(CURLOPT_UPLOAD => true, CURLOPT_INFILE => $body, CURLOPT_INFILESIZE => $length);
        }
    }
    $answered = false;
    $options[CURLOPT_HTTPHEADER] = array_values($headers);
    $options[CURLOPT_HEADERFUNCTION] = function ($curl, $line) use (&$answered) {
        $text = trim($line);
        if (preg_match('/^HTTP\/\S+ (\d{3})/', $text, $match)) {
            $answered = (int) $match[1] >= 200;
            if ($answered) {
                http_response_code((int) $match[1]);
            }
        } elseif ($answered && strpos($text, ':') && !in_array(strtolower(strstr($text, ':', true)), HOP_BY_HOP, true)) {
            header($text, false);
        }
        return strlen($line);
    };
    $options[CURLOPT_WRITEFUNCTION] = function ($curl, $part) {
        echo $part;
        flush();
        return strlen($part);
    };
    curl_setopt_array($curl, $options);
    curl_exec($curl);
    if (!$answered && in_array(curl_errno($curl), array(CURLE_COULDNT_CONNECT, 2, 35), true)) {
        return false;
    }
    if (!$answered) {
        stop_with(say('Serwer nie odpowiedział', 'The server did not answer'), say('Odśwież stronę za chwilę.', 'Refresh the page in a moment.'), '', 502);
    }
    return true;
}

if (PHP_SAPI === 'cli') {
    // Started by the task scheduler of the hosting: keeps the application running and ends.
    if (($argv[1] ?? '') !== 'keep-alive' || !is_file(HOME . '/config.php')) {
        fwrite(STDERR, "Open the site in a browser first, then run: php index.php keep-alive\n");
        exit(1);
    }
    $config = include HOME . '/config.php';
    if (!answers($config)) {
        start($config);
    }
    exit(0);
}
while (ob_get_level()) {
    ob_end_clean();
}
$config = configuration();
if (!available('curl_init') || !available('curl_exec') || !forward($config)) {
    start($config);
    if (!forward($config)) {
        starting_page();
    }
}
