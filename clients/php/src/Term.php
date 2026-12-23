<?php

declare(strict_types=1);

namespace Pressa;

/** A category, a tag or another term. Written by scripts/reference.ts. */
final readonly class Term
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Name. */
        public string $name,
        /** @var string Part of the address. */
        public string $slug,
        /** @var string Description. */
        public string $description,
        /** @var int|null Number of the parent. */
        public ?int $parent,
        /** @var string Name of the taxonomy. */
        public string $taxonomy,
        /** @var string Code of the language. */
        public string $language,
        /** @var string Page of the term. */
        public string $url,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            name: $data['name'],
            slug: $data['slug'],
            description: $data['description'],
            parent: $data['parent'] ?? null,
            taxonomy: $data['taxonomy'],
            language: $data['language'],
            url: $data['url'],
        );
    }
}
