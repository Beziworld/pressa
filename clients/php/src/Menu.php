<?php

declare(strict_types=1);

namespace Pressa;

/** A menu. Written by scripts/reference.ts. */
final readonly class Menu
{
    public function __construct(
        /** @var int Number. */
        public int $id,
        /** @var string Name. */
        public string $name,
        /** @var list<string> Places of the theme where it stands; another language is written as `header@en`. */
        public array $places,
        /** @var list<MenuItem> Lines from the top. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            name: $data['name'],
            places: $data['places'],
            items: array_map(MenuItem::from(...), $data['items']),
        );
    }
}
