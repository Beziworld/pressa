# Library, menus, widgets and people

## Files

The library searches in names, descriptions, captions and authors, sorts, and shows pictures without a description. Ticked files can be moved, described, marked or packed into one ZIP. A picture can be turned and cropped in fixed proportions.

**Large pictures** are made smaller in the browser before they are sent, so a photo from a phone also goes through a slow connection and a small server. **HEIC photos** from an iPhone are turned into JPEG in the browser, on the library screen and in the editor. A server never opens HEIC, so such a file sent in another way, for instance over the API, is refused with an explanation.

The converter is [libheif-js](https://github.com/catdad-experiments/libheif-js), which has its own licence, LGPL-3.0. It is a separate file loaded only when somebody adds a HEIC photo, and can be replaced with another build of the same library. The rest of Pressa is under the MIT licence.

**A version for a dark background** can be chosen on the screen of an image, for example for a chart with black letters. It takes the place of the image wherever that is used, when the page is dark. Give both files the same proportions. A file that only some people may open cannot be used this way.

**Pictures, films and recordings made with AI** can be marked in the library, and readers see it under the file. A mark written in the file by a program that made it is read automatically.

## Menus

Many pages can be added at once. Each item can be meant for everybody, only for guests or only for people who have signed in; what is below it follows. The screen says which items do not show, because the entry is a draft or in the trash.

## Widgets

A widget can show everywhere or only on chosen pages, and for everybody, guests or people who have signed in. The widget **Blocks** holds anything made in the editor.

## Categories and tags

Tick the ones that mean the same and choose where to merge them. Entries, categories below and menu items go to the chosen one, and old addresses lead to it. A merge can be undone for a day.

## Accounts

**Users → Add user** can send an invitation instead of a password: the person opens the link and sets a password of their own. Where people may register by themselves, **Settings → General** decides whether they confirm their address first; new sites ask for it from the start.
