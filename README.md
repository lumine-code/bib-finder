# bib-finder

Search and insert BibTeX citation keys from bibliography files.

Supports multiple `.bib` files with fuzzy search and works in any file scope.

## Features

- **Fuzzy search**: quickly find entries by author, title, or key.
- **Equation preview**: typeset formulas in the selected citation title below the results.
- **Multiple files**: use global or project-local `.bib` files.
- **Fast crawling**: project `.bib` files are discovered with the editor's bundled ripgrep.
- **Flexible insertion**: insert bare keys, `\cite{}`, or `\cite[]{}` formats.
- **Type filtering**: the entry type is appended to the search text, so `@book` narrows the list to books.
- **Recently used first**: keeps the entries you inserted at the top of the unfiltered list, ruled off from the rest.
- **Local diagnostics**: shows entry-specific parsing issues in right-hand badges and reserves one aggregated notification for file-level problems.

![Search local BibTeX entries before inserting a citation.](.github/demo.png)

## Installation

To install `bib-finder` search for it in the Install pane of the Lumine settings, or run the command `lumine --install lumine-code/bib-finder`.

## Commands

Commands available in `lumine-workspace`:

- `bib-finder:open-source-N`: open source no. N bib file,
- `bib-finder:clear-recent`: forget the recently used entries.

Commands available in `lumine-text-editor:not([mini]):not([readonly])` and `.bib-finder`:

- `bib-finder:cite`: search all configured sources,
- `bib-finder:cite-from-local`: open the citation list from local `.bib` files only,
- `bib-finder:cite-from-source-N`: open the citation list from source no. N.

Repeat the same command to close the list. Choose another source to keep the current query and citation target while the list refreshes. The previous rows stay visible but cannot be inserted until the new results are ready.

Commands available in `.bib-finder`:

- `bib-finder:insert-key`: insert `<key>`,
- `bib-finder:insert-cite`: insert `\cite{<key>}`,
- `bib-finder:insert-cite-square`: insert `\cite[]{<key>}` with the cursor between the brackets,
- `bib-finder:rebuild-cache`: reload entries from the `.bib` sources,
- `bib-finder:remove-from-recent`: drop the selected entry from the recent section, offered only while a recent one is selected.

## Usage

Pause on a citation to preview formulas in a quoted or braced title. The preview uses local MathJax for titles up to 4,096 UTF-16 units. Inherited titles, string macros and concatenations keep their decoded summary in the list. Search and insertion always use the original index.

To use the package, you need a bibliography file in BibTeX format `.bib`. This file should be created and maintained by the user. There are two ways to use it:

- global: you can specify the file paths in the package settings,
- local: you can use files in project directory.

Here's an example of the content in a bibliography file:

```bib
@book{fhck07,
  author = "Hartmann, Friedel and Katz, Casimir",
  title = "Structural Analysis with Finite Elements",
  publisher = "Springer-Verlag Berlin Heidelberg",
  address = "Germany",
  year = "2007",
  ISBN = "10-3-540-49698",
}

@book{stng51,
  author = "S. Timoshenko and J. N. Goodier",
  title = "Theory of elasticity",
  publisher = "{McGRAW-HILL BOOK Company Inc.}",
  address = "New York, Toronto, London",
  year = "1951",
}
```

## Customization

The citation list can be restyled from your stylesheet, e.g.:

```css
.bib-finder {
  .tag {
    color: var(--accent-link-color);
  }
  .secondary-line {
    color: var(--text-color-subtle);
  }
}
```

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!
