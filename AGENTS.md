# Regras do Projeto Streamdisc

## Deploy Automático e Verificação no Render
Sempre que alterações forem enviadas (`git push`) para `origin/main` neste repositório:
1. Abrir o painel do Render (`https://dashboard.render.com/`) usando o subagente de navegador (`browser`) no serviço **`streamdisc-11jorge`** (`https://streamdisc-11jorge.onrender.com`).
2. Verificar se o commit mais recente já está em deploy ou ativo (**Live**).
3. Caso o commit mais recente ainda não tenha iniciado o deploy automaticamente, clicar em **Manual Deploy → Deploy latest commit** e aguardar o status **Live**.
4. Confirmar na URL pública `https://streamdisc-11jorge.onrender.com/sala/11jorge` que a nova versão entrou no ar.
