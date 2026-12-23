<?php

declare(strict_types=1);

namespace Pressa;

/** An address that hears about events. Written by scripts/reference.ts. */
final readonly class Hook
{
    public function __construct(
        /** @var string Identifier. */
        public string $id,
        /** @var string Address. */
        public string $url,
        /** @var string `post.published`, `post.updated`, `post.removed`, `comment.created`, `form.sent`, `order.created`, `order.status` or `booking.made`. */
        public string $event,
        /** @var \DateTimeImmutable When it was added. */
        public \DateTimeImmutable $created_at,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            url: $data['url'],
            event: $data['event'],
            created_at: new \DateTimeImmutable($data['created_at']),
        );
    }
}
