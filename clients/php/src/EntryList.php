<?php

declare(strict_types=1);

namespace Pressa;

/** A page of a list. Written by scripts/reference.ts. */
final readonly class EntryList
{
    public function __construct(
        /** @var list<Entry> Entries without content and fields. */
        public array $items,
        /** @var int This page. */
        public int $page,
        /** @var int How many pages there are. */
        public int $pages,
        /** @var int How many entries there are. */
        public int $total,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Entry::from(...), $data['items']),
            page: $data['page'],
            pages: $data['pages'],
            total: $data['total'],
        );
    }
}
