<?php

declare(strict_types=1);

namespace Pressa;

/** A person who has published something. Written by scripts/reference.ts. */
final readonly class Author
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Name shown to readers. */
        public string $name,
        /** @var string Part of the address. */
        public string $slug,
        /** @var string About the person. */
        public string $bio,
        /** @var string Page of the author. */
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
            bio: $data['bio'],
            url: $data['url'],
        );
    }
}
