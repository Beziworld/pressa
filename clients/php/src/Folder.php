<?php

declare(strict_types=1);

namespace Pressa;

/** A folder of the library. Written by scripts/reference.ts. */
final readonly class Folder
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Name. */
        public string $name,
        /** @var int|null Number of the parent. */
        public ?int $parent,
        /** @var int How many files it holds. */
        public int $files,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            name: $data['name'],
            parent: $data['parent'] ?? null,
            files: $data['files'],
        );
    }
}
