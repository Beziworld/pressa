<?php

declare(strict_types=1);

namespace Pressa;

/** Events after the given one. Written by scripts/reference.ts. */
final readonly class EventList
{
    public function __construct(
        /** @var list<Event> Events, oldest first. */
        public array $items,
        /** @var int Number to ask after next time. */
        public int $last,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Event::from(...), $data['items']),
            last: $data['last'],
        );
    }
}
