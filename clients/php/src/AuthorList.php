<?php

declare(strict_types=1);

namespace Pressa;

/** Authors. Written by scripts/reference.ts. */
final readonly class AuthorList
{
    public function __construct(
        /** @var list<Author> Authors. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Author::from(...), $data['items']),
        );
    }
}
