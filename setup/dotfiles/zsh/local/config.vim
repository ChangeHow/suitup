" Editing defaults
syntax enable
set relativenumber
set expandtab
set tabstop=2
set shiftwidth=2
set cursorline
highlight CursorLine cterm=NONE ctermbg=235 guibg=Grey10

" Leave insert mode and navigate in larger steps
inoremap jk <Esc>
nnoremap <C-j> 3j
nnoremap <C-k> 3k
nnoremap <C-e> 3e
nnoremap <C-b> 3b
