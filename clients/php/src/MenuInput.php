<?php

declare(strict_types=1);

namespace Pressa;

/** A menu to create or change. Properties left out stay; a given list of items or places replaces the whole list. Written by scripts/reference.ts. */
final readonly class MenuInput
{
    public function __construct(
        /** @var string|null Name; needed for a new menu. */
        public ?string $name,
        /** @var list<string>|null Places of the theme. */
        public ?array $places,
        /** @var list<MenuItem>|null Lines from the top. */
        public ?array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            name: $data['name'] ?? null,
            places: $data['places'] ?? null,
            items: isset($data['items']) ? array_map(MenuItem::from(...), $data['items']) : null,
        );
    }
}
