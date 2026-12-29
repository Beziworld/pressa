<?php

declare(strict_types=1);

namespace Pressa;

/** Menus. Written by scripts/reference.ts. */
final readonly class MenuList
{
    public function __construct(
        /** @var list<Menu> Menus. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Menu::from(...), $data['items']),
        );
    }
}
