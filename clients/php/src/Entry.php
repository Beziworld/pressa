<?php

declare(strict_types=1);

namespace Pressa;

/** An entry: a post, a page or another type of content. Written by scripts/reference.ts. */
final readonly class Entry
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Type of content. */
        public string $type,
        /** @var string `publish`, `future`, `draft`, `pending`, `revise`, `private` or `trash`. */
        public string $status,
        /** @var string Title. */
        public string $title,
        /** @var string Part of the address. */
        public string $slug,
        /** @var string Code of the language. */
        public string $language,
        /** @var bool Closed with a password or for some people only. */
        public bool $protected,
        /** @var \DateTimeImmutable|null When it was published. */
        public ?\DateTimeImmutable $published_at,
        /** @var \DateTimeImmutable|null When it goes away. */
        public ?\DateTimeImmutable $expires_at,
        /** @var \DateTimeImmutable Last change. */
        public \DateTimeImmutable $updated_at,
        /** @var int|null Number of the parent. */
        public ?int $parent,
        /** @var int Raised by each save. */
        public int $version,
        /** @var string Address on the site. */
        public string $url,
        /** @var string Short description. */
        public string $excerpt,
        /** @var AuthorName|null Author. */
        public ?AuthorName $author,
        /** @var list<AuthorName> Everybody who signs the entry, the author first. */
        public array $authors,
        /** @var Media|null Main picture. */
        public ?Media $image,
        /** @var array<string, list<Term>> Terms by the name of the taxonomy. */
        public array $terms,
        /** @var array<string, int> Numbers of translations by the code of the language. */
        public array $translations,
        /** @var string|null HTML as visitors get it; null when the entry is protected. Not on lists. */
        public ?string $content,
        /** @var array<string, mixed>|null Custom fields. Not on lists. */
        public ?array $fields,
        /** @var string|null Text of the editor, for accounts that may edit the entry. Not on lists. */
        public ?string $source,
        /** @var bool|null Whether a preview shows work that has not been saved. Only in a preview. */
        public ?bool $unsaved,
        /** @var \DateTimeImmutable|null When the shown text was written. Only in a preview. */
        public ?\DateTimeImmutable $changed_at,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            type: $data['type'],
            status: $data['status'],
            title: $data['title'],
            slug: $data['slug'],
            language: $data['language'],
            protected: $data['protected'],
            published_at: isset($data['published_at']) ? new \DateTimeImmutable($data['published_at']) : null,
            expires_at: isset($data['expires_at']) ? new \DateTimeImmutable($data['expires_at']) : null,
            updated_at: new \DateTimeImmutable($data['updated_at']),
            parent: $data['parent'] ?? null,
            version: $data['version'],
            url: $data['url'],
            excerpt: $data['excerpt'],
            author: isset($data['author']) ? AuthorName::from($data['author']) : null,
            authors: array_map(AuthorName::from(...), $data['authors']),
            image: isset($data['image']) ? Media::from($data['image']) : null,
            terms: array_map(static fn (array $list): array => array_map(Term::from(...), $list), $data['terms'] ?? []),
            translations: $data['translations'],
            content: $data['content'] ?? null,
            fields: $data['fields'] ?? null,
            source: $data['source'] ?? null,
            unsaved: $data['unsaved'] ?? null,
            changed_at: isset($data['changed_at']) ? new \DateTimeImmutable($data['changed_at']) : null,
        );
    }
}
