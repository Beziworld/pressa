<?php

declare(strict_types=1);

namespace Pressa;

/** Folders of the library. Written by scripts/reference.ts. */
final readonly class FolderList
{
    public function __construct(
        /** @var list<Folder> Folders. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Folder::from(...), $data['items']),
        );
    }
}
