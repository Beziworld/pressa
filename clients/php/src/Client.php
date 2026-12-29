<?php

declare(strict_types=1);

namespace Pressa;

/** Connects to a site made with Pressa. Needs the curl extension and nothing else. */
final class Client
{
    private readonly string $root;

    /**
     * @param string $url Address of the site.
     * @param string $key Key from the Security screen of an account; without it only published content is given.
     * @param int $timeout Seconds to wait for an answer.
     */
    public function __construct(string $url, #[\SensitiveParameter] private readonly string $key = '', private readonly int $timeout = 15)
    {
        $this->root = rtrim($url, '/') . '/api';
    }

    public function site(): Site
    {
        return Site::from($this->call('GET', '/v1'));
    }

    /** @param array<string, scalar|null> $query page, per_page, search, term, author, sort, order, language, status */
    public function list(string $type, array $query = []): EntryList
    {
        return EntryList::from($this->call('GET', '/v1/content/' . rawurlencode($type), $query));
    }

    /**
     * Every entry of a list, read page by page.
     *
     * @param array<string, scalar|null> $query
     * @return \Generator<int, Entry>
     */
    public function all(string $type, array $query = []): \Generator
    {
        $page = 1;
        do {
            $list = $this->list($type, ['page' => $page] + $query + ['per_page' => 100]);
            foreach ($list->items as $entry) {
                yield $entry;
            }
        } while ($page++ < $list->pages);
    }

    public function entry(string $type, int|string $id): Entry
    {
        return Entry::from($this->call('GET', $this->place($type, $id)));
    }

    public function find(string $type, int|string $id): ?Entry
    {
        try {
            return $this->entry($type, $id);
        } catch (PressaException $error) {
            if ($error->getCode() === 404) {
                return null;
            }
            throw $error;
        }
    }

    /** @param array<string, mixed> $input See EntryInput in the documentation. */
    public function create(string $type, array $input): Entry
    {
        return Entry::from($this->call('POST', '/v1/content/' . rawurlencode($type), [], $input));
    }

    /** @param array<string, mixed> $input Give `version` to refuse the change when somebody has saved in the meantime. */
    public function update(string $type, int|string $id, array $input): Entry
    {
        return Entry::from($this->call('PATCH', $this->place($type, $id), [], $input));
    }

    public function remove(string $type, int|string $id): void
    {
        $this->call('DELETE', $this->place($type, $id));
    }

    /** @return list<Term> */
    public function terms(string $taxonomy): array
    {
        return TermList::from($this->call('GET', '/v1/terms/' . rawurlencode($taxonomy)))->items;
    }

    /** @param array<string, mixed> $input See TermInput in the documentation. */
    public function addTerm(string $taxonomy, array $input): Term
    {
        return Term::from($this->call('POST', '/v1/terms/' . rawurlencode($taxonomy), [], $input));
    }

    /** @param array<string, mixed> $input See TermInput in the documentation. */
    public function changeTerm(string $taxonomy, int|string $id, array $input): Term
    {
        return Term::from($this->call('PATCH', '/v1/terms/' . rawurlencode($taxonomy) . '/' . rawurlencode((string) $id), [], $input));
    }

    public function removeTerm(string $taxonomy, int|string $id): void
    {
        $this->call('DELETE', '/v1/terms/' . rawurlencode($taxonomy) . '/' . rawurlencode((string) $id));
    }

    /** @return list<Author> */
    public function authors(): array
    {
        return AuthorList::from($this->call('GET', '/v1/authors'))->items;
    }

    /** @param array<string, scalar|null> $query page, per_page, search, folder */
    public function media(array $query = []): MediaList
    {
        return MediaList::from($this->call('GET', '/v1/media', $query));
    }

    /** @param array{title?: string, alt?: string, folder?: int} $values */
    public function upload(string $file, array $values = [], ?string $name = null): Media
    {
        if (!is_file($file)) {
            throw new PressaException('There is no file ' . $file . '.');
        }
        return Media::from($this->call('POST', '/v1/media', [], ['file' => new \CURLFile($file, null, $name ?? basename($file))] + $values, true));
    }

    /** @param array<string, mixed> $input See MediaInput in the documentation. */
    public function describeMedia(int|string $id, array $input): Media
    {
        return Media::from($this->call('PATCH', '/v1/media/' . rawurlencode((string) $id), [], $input));
    }

    public function removeMedia(int|string $id): void
    {
        $this->call('DELETE', '/v1/media/' . rawurlencode((string) $id));
    }

    /**
     * Finished links of the menu that stands in a place of the theme.
     *
     * @return list<Link>
     */
    public function navigation(string $place, ?string $language = null): array
    {
        return LinkList::from($this->call('GET', '/v1/navigation/' . rawurlencode($place), ['language' => $language]))->items;
    }

    /** @return list<Menu> */
    public function menus(): array
    {
        return MenuList::from($this->call('GET', '/v1/menus'))->items;
    }

    public function menu(int|string $id): Menu
    {
        return Menu::from($this->call('GET', '/v1/menus/' . rawurlencode((string) $id)));
    }

    /** @param array<string, mixed> $input See MenuInput in the documentation. */
    public function addMenu(array $input): Menu
    {
        return Menu::from($this->call('POST', '/v1/menus', [], $input));
    }

    /** @param array<string, mixed> $input See MenuInput in the documentation. */
    public function changeMenu(int|string $id, array $input): Menu
    {
        return Menu::from($this->call('PATCH', '/v1/menus/' . rawurlencode((string) $id), [], $input));
    }

    public function removeMenu(int|string $id): void
    {
        $this->call('DELETE', '/v1/menus/' . rawurlencode((string) $id));
    }

    /** @param array<string, scalar|null> $query page, per_page, entry, status */
    public function comments(array $query = []): CommentList
    {
        return CommentList::from($this->call('GET', '/v1/comments', $query));
    }

    /** @param array<string, mixed> $input See CommentInput in the documentation. */
    public function comment(array $input): Comment
    {
        return Comment::from($this->call('POST', '/v1/comments', [], $input));
    }

    /** @param array<string, mixed> $input See CommentChange in the documentation. */
    public function changeComment(int|string $id, array $input): Comment
    {
        return Comment::from($this->call('PATCH', '/v1/comments/' . rawurlencode((string) $id), [], $input));
    }

    public function removeComment(int|string $id): void
    {
        $this->call('DELETE', '/v1/comments/' . rawurlencode((string) $id));
    }

    /** @return list<Hook> */
    public function hooks(): array
    {
        return HookList::from($this->call('GET', '/v1/hooks'))->items;
    }

    /** Sends every event of a kind to an address. The returned secret signs them and is shown once. */
    public function subscribe(string $url, string $event): HookSecret
    {
        return HookSecret::from($this->call('POST', '/v1/hooks', [], ['url' => $url, 'event' => $event]));
    }

    public function unsubscribe(int|string $id): void
    {
        $this->call('DELETE', '/v1/hooks/' . rawurlencode((string) $id));
    }

    /** @return list<Folder> */
    public function folders(): array
    {
        return FolderList::from($this->call('GET', '/v1/folders'))->items;
    }

    /** What has changed after the given event; ask again with `last`. Without a number only `last` is given. */
    public function eventsAfter(?int $after = null, string ...$names): EventList
    {
        return EventList::from($this->call('GET', '/v1/events', ['after' => $after, 'names' => $names ? implode(',', $names) : null]));
    }

    /** The entry a person is writing, with the pass from the address opened by the editor. */
    public function preview(#[\SensitiveParameter] string $token): Entry
    {
        return Entry::from($this->call('GET', '/v1/preview', [], null, false, $token));
    }

    /**
     * @param array<string, mixed> $variables
     * @return array<string, mixed>
     */
    public function graphql(string $query, array $variables = []): array
    {
        $answer = $this->call('POST', '/graphql', [], ['query' => $query, 'variables' => (object) $variables]);
        if (!empty($answer['errors'])) {
            throw new PressaException(implode("\n", array_column($answer['errors'], 'message')), 200);
        }
        return $answer['data'] ?? [];
    }

    private function place(string $type, int|string $id): string
    {
        return '/v1/content/' . rawurlencode($type) . '/' . rawurlencode((string) $id);
    }

    /**
     * @param array<string, scalar|null> $query
     * @param array<string, mixed>|null $body
     * @return array<string, mixed>
     */
    private function call(string $method, string $path, array $query = [], ?array $body = null, bool $form = false, #[\SensitiveParameter] string $token = ''): array
    {
        $text = http_build_query(array_filter($query, static fn ($value) => $value !== null));
        $headers = ['Accept: application/json'];
        if (($key = $token ?: $this->key) !== '') {
            $headers[] = 'Authorization: Bearer ' . $key;
        }
        $curl = curl_init($this->root . $path . ($text === '' ? '' : '?' . $text));
        curl_setopt_array($curl, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $this->timeout, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS_STR => 'http,https']);
        if ($body !== null) {
            curl_setopt($curl, CURLOPT_POSTFIELDS, $form ? $body : json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
            if (!$form) {
                $headers[] = 'Content-Type: application/json';
            }
        }
        curl_setopt($curl, CURLOPT_HTTPHEADER, $headers);
        $answer = curl_exec($curl);
        if (!is_string($answer)) {
            throw new PressaException(curl_error($curl) ?: 'The site did not answer.');
        }
        $status = (int) curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        $data = json_decode($answer, true);
        if ($status < 200 || $status >= 300) {
            throw new PressaException(is_array($data) && isset($data['error']) ? (string) $data['error'] : 'HTTP ' . $status, $status);
        }
        return is_array($data) ? $data : [];
    }
}
