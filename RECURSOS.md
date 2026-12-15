# Recursos do Kestrel

O que o navegador já faz e onde fica no código. Atualize esta lista a cada recurso novo ou removido.

Kestrel é um navegador para Windows em Tauri 2 sobre o WebView2 (o Chromium do Edge). Cada janela tem uma webview para a barra (React em `src/App.tsx`) e uma webview por aba. A primeira janela é `main`, com a barra `ui` e as abas `aba-N`; as outras são `janela-N`, com a barra `ui-N` e as abas `aba-jN-M`. As janelas nascem em `src-tauri/src/janelas.rs`, e as abas em `src-tauri/src/main.rs`.

## Abas e janelas

- **Abas** em cima ou numa coluna à esquerda (Configurações ou paleta). Ctrl+T abre, Ctrl+W fecha, Ctrl+Tab e Ctrl+Shift+Tab trocam. As abas podem ser arrastadas para mudar a ordem. (`App.tsx`)
- **Reabrir aba fechada (Ctrl+Shift+T)**: volta no mesmo lugar, espaço e grupo; também no menu ⋮, no menu da aba e na paleta. Guarda as 25 últimas, só na memória. (`fechadas.ts`)
- **Fixar aba** (botão direito na aba, paleta): fica pequena, só o ícone, no começo da faixa (na lateral, com o título), fora de grupos e sem o X; o Ctrl+W não fecha (a aba balança), fecha pelo botão direito ou clique do meio. Fica fixada na sessão. (`grupos.ts` `juntar`)
- **Silenciar aba**: alto-falante na aba que toca som; o clique silencia (riscado) e volta. Também no botão direito na aba e na paleta. Vale até fechar a aba, mesmo se ela for descartada e recriada. (`som.rs`)
- **Grupos de abas** como os do Chrome: rótulo colorido, recolher e expandir. (`grupos.ts`)
- **Espaços** (ex.: Pessoal e Trabalho): cada espaço tem cookies, logins e extensões separados, numa pasta própria do WebView2. (`espacos.ts`, `pasta_do_espaco` no `main.rs`)
- **Tela dividida**: duas abas lado a lado, com divisória arrastável (clique duplo volta para o meio). (`divisao.ts`)
- **Abas em foto** (liberar memória): ao sair de uma aba, o Kestrel tira uma foto dela (enquanto ela ainda está por baixo da aba nova) e guarda a rolagem. Fora de vista pelo tempo das Configurações (5 min por padrão), a página fecha e devolve toda a memória (uma aba escondida passa de 70–220 MB para a foto, ~0,2 MB). Ao voltar, a foto aparece na hora, a página reabre por baixo no mesmo ponto e a foto some quando ela carrega. Aba tocando som não fecha; com algo digitado pela pessoa, só dorme (suspensa). A foto também vai para o disco (menos das abas anônimas): ao abrir o navegador, as abas da sessão anterior aparecem na hora pela foto e voltam no mesmo ponto. Ficam só as fotos das abas da sessão, por até 7 dias; "Limpar dados" com o cache apaga todas. (`foto.rs`, `foto.js`, `nativo.rs`)
- **Memória apertada**: a cada 15 s o Kestrel olha a memória do Windows; com 85% ou mais em uso, as abas escondidas há pelo menos 30 s liberam a memória na hora (com foto, a página fecha; sem foto ou com algo digitado, dorme), sem esperar o tempo das Configurações. Com "Nunca" nas Configurações, não mexe. (`pressao.rs`, `nativo.rs`)
- **Prévia da aba**: parando o mouse numa aba, aparece um cartão com o título, o site, o estado (memória, dormindo, memória liberada) e a foto da página. Com um cartão aberto, o da aba vizinha aparece na hora. (`App.tsx`, `foto.rs`)
- **Várias janelas** (Ctrl+N, menu ⋮, paleta): todas no mesmo processo e no mesmo perfil. A barra da janela mais antiga é a "principal": ela cuida da sincronização, da atualização e dos pedidos das páginas do navegador. Quando essa janela fecha, a próxima assume. Fechar a última janela fecha o navegador. (`janelas.rs`, `janelas.ts`)
- **Destacar aba como no Chrome**: arrastar uma aba para fora da faixa (40 px) abre uma janela nova com ela, presa ao mouse até soltar. A página não recarrega: a mesma webview muda de janela. Soltar sobre a faixa de abas (ou a coluna lateral) de outra janela junta a aba ali, no ponto onde soltou. Uma janela de uma aba só é arrastada inteira e se junta do mesmo jeito. (`destacar_aba`, `arrastar_janela` e `juntar` no `janelas.rs`)
- **Sessão**: ao abrir, continua de onde parou ou abre uma nova aba (Configurações). As abas restauradas só carregam quando clicadas. Cada janela guarda a própria sessão (`sessao` e `sessao:janela-N`), e ao abrir todas as janelas voltam. Fechar uma janela pelo X, com outras abertas, esquece a sessão dela. (`App.tsx`)
- **Aba e janela anônimas** (InPrivate): nada fica guardado. Ctrl+Shift+N abre a janela anônima; nela, o Ctrl+N abre outra janela anônima.
- **Popups e janelas abertas pelos sites** abrem em janela própria, no mesmo perfil da aba. (`janela_nova` no `main.rs`)
- **Navegador padrão do Windows**: o Kestrel instalado se registra como navegador ao abrir; nas Configurações aparece se ele é o padrão e o botão "Tornar padrão" abre a tela do Windows para escolher. Links de outros programas e arquivos .html abertos pelo Explorer viram aba nova; com o Kestrel já aberto, vão para a janela dele (uma instância só; a janela anônima fica de fora). O desinstalador apaga o registro. (`padrao.rs`, `padrao.ts`, `windows/hooks.nsh`)
- **Memória por aba**: mostra quanto cada aba gasta. (`memoria.rs`)

## Barra de endereço

- **Endereço ou busca**: domínio vira https; IP e localhost viram http; o resto é busca no mecanismo escolhido nas Configurações. (`endereco.ts`)
- **Sugestões** do histórico e dos favoritos enquanto digita, com autocompletar.
- **Paleta de comandos (Ctrl+K)**: trocar de aba, rodar ações do navegador ou abrir favorito, histórico, aba aberta em outro computador (sincronização), endereço ou busca. (`paleta.ts`)
- **Selos na barra**: cadeado (https), zoom fora de 100%, chave (há senha salva para o site), estrela (favorito), traduzir, escudo (quantos anúncios foram bloqueados) e "Adicionar ao Kestrel" na Chrome Web Store.
- **Cor da página**: a barra adapta a cor à página aberta, sobre o Mica do Windows 11: a theme-color do site ou o fundo do topo (cor ou primeira cor de um degradê). Sem fundo, o que o navegador pinta (escuro com `color-scheme: dark`); página invertida por filtro vai invertida. Dá para desligar nas Configurações ("Barra com a cor do site"). (`cor.js`, `tom.ts`)
- **Tema**: do Windows, claro ou escuro (Configurações > Aparência). Vale para a barra, as janelas e páginas do Kestrel e o `prefers-color-scheme` dos sites, em todos os espaços e na anônima. (`definir_tema` e `aplicar_tema` no `main.rs`)
- **Atualização do navegador**: ícone ao lado do minimizar quando há versão nova; pode baixar sozinho ao abrir (Configurações). (`atualizacao.ts`, release no GitHub Actions)

## Navegação

- Voltar, avançar, recarregar (F5) e parar.
- **Buscar na página (Ctrl+F)**, com contagem e anterior/próximo. (`nativo.rs`)
- **Zoom** por aba: Ctrl +, Ctrl −, Ctrl+0 e Ctrl+roda do mouse.
- **Tela cheia de vídeo**: a aba ocupa a janela inteira.
- **Ferramentas do desenvolvedor**: F12 ou Ctrl+Shift+I.
- **Modo leitura** (F9, botão do livro na barra quando a página parece um artigo, menu ⋮, paleta): o texto principal por cima da própria página, sem o CSS do site, com letra maior/menor e tema claro, sépia ou escuro (guardados para a próxima vez). Usa o Readability da Mozilla (Apache 2.0, `src-tauri/src/leitura/`). (`leitura.rs`, `leitura.js`, `legivel.js`)
- **Picture-in-picture**: com vídeo tocando, botão na barra (e menu ⋮, paleta) leva o maior vídeo para a janelinha flutuante do navegador; de novo, volta. Vale também em site que desliga o PiP. Só vídeo do frame de cima. (`pip.rs`, `pip/`)
- **Capturar a página** (Ctrl+Shift+S = parte visível; menu ⋮ e paleta também para a página inteira): a imagem vai para a área de transferência (bitmap e PNG, cola no Paint, WhatsApp, Word...) e para Downloads ("Captura site data hora.png"), e aparece na lista de downloads com o tamanho. Página inteira até 16.384 px da tela (mais longa: só o começo, com aviso). Imagens que a página só carrega ao rolar podem faltar. (`captura.rs`)
- **Imprimir e salvar página** (menu ⋮, paleta; Ctrl+P e Ctrl+S): prévia de impressão do navegador, com "Salvar como PDF", e "Salvar como" (página completa, só HTML ou arquivo único). Dentro da página os atalhos ficam com o WebView2, para o site poder usar o Ctrl+S. (`main.rs`: `imprimir`, `salvar_pagina`)

## Páginas do navegador

- **Nova aba**: logo, campo "Para onde vamos?", favoritos, mais visitados e as abas abertas nos outros computadores (sincronização). (`novaaba.html`, `pagina-nova-aba.ts`)
- **Histórico (Ctrl+H)**: linha do tempo com cada visita dos últimos 90 dias, por dia e hora ("Mostrar mais" para trás), busca, apagar uma visita e apagar tudo. As visitas ficam no IndexedDB do app (`linha-do-tempo.ts`); o resumo por endereço (última visita e contagem), que alimenta sugestões, paleta e mais visitados, segue no localStorage (`historico.ts`). Na primeira vez, o histórico de antes entra na linha do tempo. (`pagina-historico.ts`)
- **Favoritos**: estrela na barra e lista na nova aba (blocos sem pasta, depois as pastas). (`favoritos.ts`)
- **Organizar favoritos (Ctrl+Shift+O, menu ⋮, paleta, "Organizar" na nova aba)**: pastas ao lado (com pastas dentro de pastas), editar nome, endereço e pasta, arrastar para reordenar ou para outra pasta, pesquisar, renomear e excluir pasta (com Desfazer), importar o HTML do Chrome, Edge ou Firefox e exportar no mesmo formato (vai para Downloads). Pasta nova: digitar o nome ao editar (`/` para subpasta). (`favoritos.html`, `pagina-favoritos.ts`)
- **Importar do Chrome ou do Edge** (Configurações): favoritos e histórico (3.000 endereços mais recentes) direto do perfil escolhido, sem repetir o que já existe; senhas só do Edge, direto para o cofre. As senhas do Chrome novo (v20) são presas a ele: para elas, o CSV. Lê o SQLite pela `winsqlite3.dll` do Windows. (`importar.rs`, `importar.ts`)
- **Downloads (Ctrl+J)**: lista na barra com progresso, cancelar, abrir e mostrar na pasta. (`downloads.rs`, `downloads.ts`)
- **Configurações**: sincronização, tema e cor do site na barra, navegador padrão, mecanismo de busca, ao abrir o navegador, abas na lateral, tempo para liberar a memória das abas, vídeos e chats ao clicar, bloqueio de anúncios, senha do Windows para preencher, extensões e atualizações. (`configuracoes.html`, `pagina-configuracoes.ts`, `config.ts`)
- **Componentes das páginas** no jeito dos Ajustes do Mac, iguais em todas (Configurações, Sincronização, Senhas, Favoritos, Histórico): chave liga/desliga para ajuste que vale na hora, caixa de marcar para escolhas de um botão (o que limpar, o que importar), opção redonda, botão (normal, principal azul e perigo vermelho) e lista com as setas num quadradinho azul; o menu da lista abre fosco, com o visto na escolhida (`appearance: base-select` do WebView2). Claro e escuro com o tema. (`controles.css`)

## Senhas

- **Gerenciador próprio**: arquivo cifrado com DPAPI (só o mesmo usuário do Windows abre). Mostrar e copiar uma senha pedem o Windows Hello. (`senhas.rs`, `senhas.html`)
- **Salvar ao fazer login**: a barra pergunta se quer salvar ou atualizar.
- **Preencher**: lista de contas embaixo do campo de login, numa webview à parte, então o site não vê quais contas existem. Antes de preencher, pede o Windows Hello (PIN ou digital) ou a senha do Windows; vale por 5 minutos (junto com mostrar/copiar) e dá para desligar nas Configurações. Se a aba mudar de site enquanto a janela do Windows está aberta, não preenche. (`popup-senha.ts`, `senhas.rs`)
- **Importar CSV** do Chrome e de outros gerenciadores.
- **Senha forte no cadastro**: clicando no campo de senha de um cadastro ou de troca de senha (autocomplete new-password, senha + confirmar, ou nome/endereço com cadastro, registro, signup...), a lista embaixo do campo oferece "Usar senha forte" (16 caracteres: minúsculas, maiúsculas, dígitos e um símbolo, sem letras parecidas; respeita o maxlength). Usar preenche a senha e o "confirmar senha" e já salva a conta, com o e-mail que estiver no formulário; ao enviar o cadastro, o usuário é acertado. Se o site já tem essa conta salva (troca de senha), só salva depois que o site aceitar, pelo "Atualizar a senha?". O site só vê a senha se a pessoa usar. (`senhas.rs`: `SCRIPT_CAPTURA`, `usar_senha_forte`; `popup-senha.ts`)
- **Verificar senhas** (janela Senhas): marca as fracas (curtas, de um tipo de caractere só, sequências, senhas comuns) e as repetidas em outros sites, com filtros. "Procurar em vazamentos" consulta o Have I Been Pwned por k-anonimato: vai só o começo (5 caracteres) do SHA-1 de cada senha, com enchimento na resposta; a comparação é feita no computador. (`senhas.rs`: `fraca`, `repetidas`, `verificar_vazamentos`; `pagina-senhas.ts`)
- **Exportar senhas** (janela Senhas): pede o Windows Hello e grava um CSV no formato do Chrome nos Downloads ("Senhas do Kestrel AAAA-MM-DD.csv"), que Chrome, Edge, Firefox e Bitwarden importam. (`senhas.rs`: `exportar_senhas`)

## Sincronização

- **Entre os computadores da pessoa** (menu ⋮, paleta, Configurações): favoritos (com pastas e ordem), histórico (resumo e linha do tempo de 90 dias), senhas e abas abertas, por uma pasta que ela já sincroniza (OneDrive, Google Drive, Dropbox, pasta da rede). Sem servidor: cada computador grava só o próprio arquivo (`<id>.kestrel`) e lê os dos outros. Os arquivos vão comprimidos e cifrados com AES-256-GCM, com a chave tirada da senha de sincronização (PBKDF2-SHA256, 600 mil voltas); o `chave.kestrel` da pasta guarda o sal e uma prova para conferir a senha no segundo computador. A chave fica neste computador cifrada com DPAPI. Ligar com senhas pede o Windows Hello. (`sincronia.rs`, `sincronia.ts`, `pagina-sincronia.ts`)
- **Junção item a item**: vale a mudança mais nova entre o item e a exclusão dele. Favoritos, histórico e visitas guardam quando mudaram e o que foi apagado (`marcas.ts`); as senhas guardam as contas apagadas no cofre (`apagadas`). Apagar num computador apaga nos outros; "Limpar dados" do histórico também. Visitas que vieram de outro computador ficam marcadas com o id dele e não voltam no arquivo deste.
- **Quando roda**: ao abrir, a cada 2 minutos, 5 s depois de mudar um favorito ou uma senha e no "Sincronizar agora". O arquivo só é gravado quando o conteúdo muda. Desligar tira o arquivo deste computador da pasta; o que já veio dos outros fica.

## Privacidade

- **Bloqueio de anúncios e rastreadores** com o motor do Brave (crate `adblock`): EasyList, EasyPrivacy, EasyList Portuguese, uBlock filters, uBlock Quick fixes e uBlock Unbreak, mais a lista de domínios do app (`listas/anuncios.txt`). Barra os pedidos por domínio, caminho, tipo (script, imagem, iframe...) e método (GET, POST) e esconde o espaço dos anúncios na página: seletores do site e genéricos pelas classes/ids que aparecem, inclusive os que chegam depois. As listas são baixadas na primeira vez e a cada 4 dias; o motor montado fica salvo e abre rápido. Ainda não roda regras procedurais (`:has-text`). (`bloqueio.rs`, `cosmetico.js`)
- **Anúncios do YouTube**: os scriptlets do uBlock Origin (o mesmo código e as mesmas regras do uBlock Origin Lite) entram nas páginas do YouTube (youtube.com, youtube-nocookie.com, youtubekids.com) antes dos scripts delas e tiram os anúncios dos dados que o player recebe, inclusive ao trocar de vídeo dentro do site. Os três arquivos (funções, regras da lista uBlock filters e fim) vêm do repositório do uBlock Origin Lite no GitHub, ao abrir e todo dia, e só valem se forem da mesma versão. A aba registra o script no WebView2 quando começa a navegar para o YouTube e tira quando vai para outro site: as outras abas não carregam nada a mais. Vídeo do YouTube embutido em outro site não tem. (`scriptlets.rs`, `NavigationStarting` no `nativo.rs`)
- **Vídeos e chats embutidos ao clicar** (Configurações, ligado por padrão): o vídeo do YouTube dentro de uma página vira uma imagem leve (miniatura e botão de play, no mesmo tamanho); o player de verdade, que abre outro processo de ~100 MB, só carrega no clique e já começa a tocar. O chat de atendimento do site (Intercom, Zendesk, Tawk.to, Crisp, JivoChat, Drift, LiveChat, Tidio, HubSpot, Freshchat) fica segurado e no lugar aparece um botão redondo; o clique carrega o chat, tenta abrir a conversa e libera o chat daquele site até fechar o navegador. (`fachada.rs`, `fachada.js`, `nativo.rs`)
- **Tradução da página** pelo Google Tradutor, oferecida quando o idioma é outro. A aba não ganha acesso de rede: quem fala com o tradutor é a barra. (`traducao.rs`, `traduzir.js`, `traducao.ts`)
- **Permissões por site**: quando um site pede câmera, microfone, localização, notificações (e outros), a barra pergunta embaixo do endereço (Permitir, Bloquear, ou fechar = bloqueia só desta vez). A escolha fica guardada no perfil do espaço; as Configurações listam o que cada espaço guardou e redefinem. Autoplay fica com o WebView2. (`permissoes.rs`, `permissoes.ts`)
- **Limpar dados de navegação** (Configurações, menu ⋮, paleta, Ctrl+Shift+Del): histórico, cookies e dados de sites, e cache, por período (última hora até tudo), em todos os espaços. Dados de sites (localStorage, IndexedDB...) saem só dos sites do histórico do período; dados do próprio app e das extensões ficam. (`limpeza.rs`, `limpeza.ts`)

## Extensões do Chrome

- **Instalar da Chrome Web Store**: botão "Adicionar ao Kestrel" na página da extensão. A extensão fica com o mesmo id da loja. (`loja.rs`)
- **Atualização automática** das extensões da loja: 1 minuto depois de abrir e a cada 6 horas. (`loja.rs`)
- **Pasta de extensões**: extensões descompactadas também valem. (`extensoes.rs`)
- **Botão de cada extensão na barra**, com o painel abrindo embaixo e fechando ao clicar fora. O painel vê a aba ativa como "a aba atual". (`painel.rs`, `aba-ativa.js`)
- **Tela de extensões nas Configurações**: listar, remover e abrir a pasta.
- Abas anônimas não carregam extensões.

## Ainda não tem

As listas combinadas estão feitas: reabrir aba, navegador padrão, limpar dados, permissões, importar do Chrome e do Edge, imprimir e salvar, modo leitura, picture-in-picture; depois sincronização, senha forte no cadastro, verificar senhas, exportar senhas e anúncios do YouTube.

- **Scriptlets do uBlock nos outros sites**: hoje só no YouTube. Valeria para sites que barram quem usa bloqueador, ao custo de carregar uns 700 KB de script em cada página.
