// OpenAI-schema definitions for the local, workspace-scoped tools.
// These are shared by the CLI and the harness runner and sent to the model.

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'read',
      description:
        'Read a text file from the workspace. Returns the file content with line numbers. Optionally read a slice with offset/limit.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root' },
          offset: { type: 'integer', description: '1-based first line to read' },
          limit: { type: 'integer', description: 'Maximum number of lines' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_document',
      description:
        'Read the text of an office document in the workspace: .docx (paragraphs and table rows), .xlsx (cells per sheet, dates) or .pdf (text per page). A scanned PDF (images only) has no text to extract. Use read for plain text files.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root' },
          sheet: { type: 'string', description: 'For .xlsx: sheet name or 1-based number (default: the first one)' },
          page: { type: 'integer', description: 'For .pdf: page number (default: all pages)' },
          limit: { type: 'integer', description: 'Maximum number of output lines (default 2000)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write',
      description:
        'Create or overwrite a file in the workspace. Missing parent directories are created.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root' },
          content: { type: 'string', description: 'Full file content' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit',
      description:
        'Replace an exact string in a file. By default oldString must be unique. Use replaceAll to replace every occurrence.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to the workspace root' },
          oldString: { type: 'string', description: 'Exact text to replace' },
          newString: { type: 'string', description: 'Replacement text' },
          replaceAll: { type: 'boolean', description: 'Replace all occurrences' },
        },
        required: ['path', 'oldString', 'newString'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list',
      description: 'List files and folders in a workspace directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory relative to the workspace root (default: root)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'glob',
      description:
        'Find files by glob pattern (supports **, * and ?). Returns paths relative to the workspace root.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob pattern, e.g. "src/**/*.js"' },
          path: { type: 'string', description: 'Base directory (default: root)' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description:
        'Search file contents with a regular expression. Returns file:line matches (case-insensitive).',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression' },
          include: { type: 'string', description: 'Only search files matching this glob, e.g. "*.js"' },
          path: { type: 'string', description: 'Base directory (default: root)' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bash',
      description:
        'Run a shell command in the workspace root. Use for tests, builds and git. Output is truncated.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute' },
          timeout: { type: 'integer', description: 'Timeout in seconds (default 30, max 300)' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        'Fetch a URL over http(s) and return its content (status, content-type and body). HTML is converted to readable text. Blocks private hosts and warns about Cloudflare/JS-only pages. Use raw to get the original body.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http(s) URL' },
          maxLength: { type: 'integer', description: 'Max characters of the body (default 20000)' },
          raw: { type: 'boolean', description: 'Return the raw body without HTML-to-text conversion' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'speak',
      description:
        'Speak a short text aloud to the user with text-to-speech. Use it when the user asks to hear something (e.g. an audio summary). Keep it concise: the web console plays it and Telegram sends it as a voice note.',
      parameters: {
        type: 'object',
        properties: {
          texto: { type: 'string', description: 'Text to speak (long text is trimmed)' },
          voice: { type: 'string', description: 'Optional voice id, e.g. "es-AR-ElenaNeural"' },
          rate: { type: 'string', description: 'Optional speed, e.g. "+10%"' },
          pitch: { type: 'string', description: 'Optional tone, e.g. "-10Hz"' },
        },
        required: ['texto'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'screenshot',
      description:
        'Take a screenshot of a web page with a headless browser (renders JavaScript). Use it to show the user a preview of a page (e.g. a local dev server like http://127.0.0.1:5173) or to inspect it visually. Returns the console errors seen while loading. The screenshot is shown inline in the chat; pass "name" to also save it in the workspace with a friendly filename.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http(s) URL to capture' },
          fullPage: { type: 'boolean', description: 'Capture the full scrollable page (default: viewport)' },
          width: { type: 'integer', description: 'Viewport width in px (default 1280)' },
          height: { type: 'integer', description: 'Viewport height in px (default 720)' },
          name: {
            type: 'string',
            description: 'Optional filename (e.g. "captura-desktop.png") to save the capture in the workspace instead of only showing it in the chat',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description:
        'Generate an image from a text prompt with the configured image model and show it to the user in the chat. Use it when the user asks for an image, an illustration, a logo mock or similar. Describe the image in detail in the prompt.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What the image should depict (be detailed)' },
          size: {
            type: 'string',
            description: 'Size like "1024x1024" (default 1024x1024). Common: 1536x1024 (landscape), 1024x1536 (portrait).',
          },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'console_errors',
      description:
        'Open a web page with a headless browser (executes JavaScript) and return its console messages and errors. Use it to check a page for runtime errors.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http(s) URL' },
          waitMs: { type: 'integer', description: 'Extra ms to wait after load for async errors (default 1500)' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'preview_url',
      description:
        'Open a URL in the console preview panel for the user. Use it to show a page or dev server without leaving the chat.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Absolute http(s) URL to preview' } },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description:
        'Ask the user with an interactive form when you need input before continuing (choices, confirmations, short texts). Use this instead of listing numbered questions in the text: the console renders the fields and the user answers them in one go. Each question has id, label and type (text|textarea|select|confirm); for select pass options. For a single choice, prefer type "select" (or "confirm" for yes/no).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short form heading (optional)' },
          questions: {
            type: 'array',
            description: 'Questions to show the user',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Short id (slug) for the answer' },
                label: { type: 'string', description: 'Question text' },
                type: {
                  type: 'string',
                  enum: ['text', 'textarea', 'select', 'confirm'],
                  description: 'Field type (default text)',
                },
                options: { type: 'array', items: { type: 'string' }, description: 'Options for type=select' },
                placeholder: { type: 'string', description: 'Placeholder for text inputs' },
                required: { type: 'boolean', description: 'Whether an answer is required' },
              },
              required: ['id', 'label'],
            },
          },
        },
        required: ['questions'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'offer_choices',
      description:
        'Offer the user 2-6 options as tappable buttons when you need them to pick a direction (instead of writing "opción A/B/C" in the text). Tapping one sends it as the user message. Use it for quick forks; for free-form input use ask_user.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Short prompt above the buttons' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Option labels (2-6)',
          },
        },
        required: ['question', 'options'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_plan',
      description:
        'Show the user your plan or task list as an interactive checklist, so they can follow the steps and what is left. Re-emit it as you progress to update the status of each step. Read-only: it only displays, it does not track state by itself.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short heading (optional)' },
          steps: {
            type: 'array',
            description: 'Ordered steps',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'What the step is' },
                status: {
                  type: 'string',
                  enum: ['pending', 'active', 'done'],
                  description: 'Step status (default pending)',
                },
              },
              required: ['text'],
            },
          },
        },
        required: ['steps'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_chart',
      description:
        'Show the user a data chart (bar, line or pie) as a visualization in the chat, instead of writing a table or ASCII art. Pass labels (categories) and one or more series of numeric values; for pie, pass a single series of non-negative values. Re-emit it with new data to update the chart. Read-only: it only displays.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short chart heading (optional)' },
          type: { type: 'string', enum: ['bar', 'line', 'pie'], description: 'Chart type (default bar)' },
          labels: {
            type: 'array',
            items: { type: 'string' },
            description: 'Category labels (x axis / pie slices), 1-24',
          },
          series: {
            type: 'array',
            description: 'Data series (1-6). For pie only the first series is used.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Series name (legend)' },
                values: { type: 'array', items: { type: 'number' }, description: 'One value per label' },
              },
              required: ['values'],
            },
          },
          unit: { type: 'string', description: 'Optional unit for values, e.g. "USD", "%"' },
        },
        required: ['labels', 'series'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'Show the git working-tree status (short) and current branch.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Show a git diff. Default: unstaged changes. Use staged or a ref (e.g. HEAD~1).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Limit the diff to this path' },
          staged: { type: 'boolean', description: 'Diff staged (--staged) changes' },
          ref: { type: 'string', description: 'Compare against a ref, e.g. HEAD~1 or a branch' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_log',
      description: 'Show recent commits (one line each).',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', description: 'Number of commits (default 20)' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_commit',
      description:
        'Commit changes. Optionally stage the given files first. Requires a message. Does not push.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Commit message' },
          files: {
            type: 'array',
            items: { type: 'string' },
            description: 'Files to stage before committing (optional)',
          },
        },
        required: ['message'],
      },
    },
  },
];

export const TOOL_NAMES = TOOL_DEFINITIONS.map((d) => d.function.name);
