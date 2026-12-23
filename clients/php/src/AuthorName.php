<?php

declare(strict_types=1);

namespace Pressa;

/** Author of an entry. Written by scripts/reference.ts. */
final readonly class AuthorName
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Name shown to readers. */
        public string $name,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            name: $data['name'],
        );
    }
}
