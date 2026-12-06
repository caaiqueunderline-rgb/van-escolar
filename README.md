# Van Escolar

Sistema de acompanhamento de van escolar em tempo real. Funciona no navegador e pode ser instalado no celular (PWA).

- **Admin da plataforma:** cadastra as empresas de transporte (clientes) e o login de cada uma.
- **Empresa de van:** cadastra rotas, motoristas e alunos (com os logins deles) e vê as vans ao vivo.
- **Motorista:** inicia a ida ou a volta, envia o GPS e marca embarcou/faltou/desembarcou.
- **Pais:** veem a van no mapa, o status do filho, recebem avisos e informam ausência.

Um só site para todos: cada pessoa entra com e-mail e senha e cai na tela do seu perfil.
Não há cadastro aberto: o admin cria a empresa, e a empresa cria os logins de motoristas e pais
(Edge Function `supabase/functions/admin-users`).

## Tecnologia
- React + Vite + TypeScript, PWA com `vite-plugin-pwa`
- Supabase (Postgres, Auth, Realtime) com RLS: cada pai só vê o próprio filho
- Mapa gratuito: OpenStreetMap (Leaflet) e busca de endereço via Nominatim

## Escolas e melhor rota
- Cada aluno tem a sua escola. Uma rota (van) pode passar por várias escolas.
- Em **Rotas → Planejar paradas**, o sistema calcula a melhor ordem de paradas para a ida e para a volta,
  misturando casas e escolas (ex.: busca 3 alunos, deixa na escola A, busca mais 2, deixa na escola B).
  Regra: na ida a escola vem depois de buscar os alunos dela; na volta, antes de deixá-los.
- Tempos de trajeto pelo OSRM público (gratuito, ruas reais); se indisponível, usa estimativa em linha reta.
- O motorista segue a ordem salva, parada por parada.

## Notificações (Web Push)
- Os pais tocam em **Ativar notificações** e passam a receber avisos mesmo com o app fechado:
  van saiu, van chegando (a 800 m), embarcou, faltou, chegou na escola / em casa.
- No iPhone, o push só funciona com o app **instalado na tela de início** (iOS 16.4 ou mais novo).
- Quem envia é a Edge Function `supabase/functions/push`, chamada por gatilhos do banco (`pg_net`).

## Rodar localmente
```bash
npm install
npm run dev
```

## Configuração do Supabase (uma vez)
1. Recomendado: em **Authentication → Sign In / Providers**, desligue **Allow new users to sign up**
   (os logins são criados pelo admin e pelas empresas).
2. **Authentication → URL Configuration**: em *Site URL* coloque o endereço publicado
   (ex.: `https://SEU-USUARIO.github.io/van-escolar/`) e adicione o mesmo em *Redirect URLs*.
3. O e-mail padrão do Supabase envia poucas mensagens por hora. Antes de usar com clientes, configure um
   SMTP próprio em **Authentication → SMTP Settings** (ex.: Resend, Brevo).

O banco está descrito em `supabase/migrations/`.

## Publicação (GitHub Pages)
Em **Settings → Pages → Build and deployment**, escolha **GitHub Actions**. Cada push na `main` publica o site.

## Cenário de apresentação

- 2 empresas (Transporte Escolar Sol e Van Amiga Transportes), cada uma com 3 escolas, 4 vans e 5 alunos por van, já com a ordem das paradas calculada.
- Cada empresa tem 4 motoristas fixos e mais 1 para mostrar o revezamento: na Van 2, um motorista faz a manhã e outro faz a tarde e a noite.
- Todos os logins de teste usam a senha `123456`.
- No painel do admin, o botão **Iniciar simulação de apresentação** coloca as 8 vans andando ao mesmo tempo no mapa (cerca de 10 min de ida). Os pais recebem embarque, falta e chegada na escola em tempo real.
- O simulador pula qualquer van que já tenha uma viagem real em andamento.

## Motoristas e turnos

- A empresa cadastra os motoristas na aba **Motoristas** (nome, e-mail de login, telefone, senha inicial, resetar senha, ativar/desativar).
- Na aba **Vans** → Editar, monta a escala: cada motorista marca Manhã, Tarde e/ou Noite. Uma van pode ter vários motoristas e um motorista pode estar em várias vans.
- O motorista vê só as vans em que está escalado. Os pais veem o nome de quem está dirigindo a viagem do momento.
- O admin geral vê os totais da plataforma (empresas, vans, motoristas, alunos, responsáveis, vans em rota) e os números de cada empresa.

## Painel de controle

O admin geral vê o painel de todas as empresas, e cada empresa vê o seu (aba **Painel**). Ele se atualiza sozinho.
- **Agora:** vans em rota, vans sem sinal de GPS há mais de 2 min (em vermelho), embarques e entregas do dia, faltas (marcadas pelo motorista e avisadas pelos pais), viagens hoje e nos últimos 7 dias.
- **Cadastro:** empresas, vans, motoristas (e motoristas por van), alunos (e alunos por van), escolas, responsáveis com login e % com notificação ativada.
- **Pendências:** van sem motorista na escala, van sem paradas planejadas ou sem garagem, aluno sem van/escola/endereço/responsável, motorista fora da escala ou sem login. Cada pendência diz onde resolver.
- **Por empresa** (só o admin geral): tabela comparando as empresas.

## Onde cada perfil usa

| Perfil | Como acessa |
|---|---|
| Admin geral | Navegador (celular ou computador) |
| Empresa | Navegador (celular ou computador) |
| Responsáveis | Navegador. No Android dá para instalar na tela inicial; no iPhone, pelo Safari mesmo* |
| Motorista | Aplicativo Android (APK), para o GPS continuar enquanto usa o Waze ou o Maps |

\* No iPhone, as notificações só chegam se o responsável adicionar à Tela de Início (exigência da Apple). O app avisa isso na hora de ativar as notificações.

O APK abre só a área do motorista. Se outro perfil entrar nele, o app manda abrir no navegador.

## Assinantes e não assinantes

No cadastro do aluno, cada responsável é **Assinante** ou **Não assinante**.
- **Assinante:** e-mail de login obrigatório. Acompanha a van em tempo real e recebe os avisos.
- **Não assinante:** e-mail opcional (basta nome ou telefone). Fica como contato da empresa e não tem acesso ao app. Se entrar com um login antigo, vê "Sua assinatura não está ativa".
- Trocar de um para o outro vale na hora: o acesso é controlado no banco (RLS) e nas notificações.
- O painel mostra a % de alunos com assinatura e quantos responsáveis não são assinantes.
- Na demonstração, `pais.sol20@teste.com` e `pais.amiga20@teste.com` estão como não assinantes.

## Faturamento (admin geral)

No painel do admin há o bloco **Faturamento das assinaturas**:
- Total de alunos e de assinantes (responsáveis assinantes, contados uma vez por e-mail em cada empresa).
- **Ticket médio** por assinante por mês, editável na tela e salvo no banco (`platform_settings`). Começa em R$ 50.
- **Faturamento mensal** = assinantes × ticket, mais o valor anual.
- **Se todos assinassem** = (assinantes + não assinantes) × ticket, e quanto ainda não foi capturado.
- A tabela por empresa mostra assinantes e faturamento de cada uma.

## Mensalidade por aluno

- No cadastro do aluno, o campo **Mensalidade (R$)** guarda quanto a família paga à van. Cada aluno pode ter um valor diferente.
- O painel mostra o total de mensalidades por mês, a média por aluno e os alunos sem valor (pendência). O admin geral vê a soma de todas as empresas e a tabela por empresa.

## Procurar van escolar (cadastro voluntário dos pais)

- Na tela de login aparece **Ainda não tem van? → Procurar van escolar** (`#/procurar`). Funciona sem login.
- A família marca a casa e a escola no mapa. Aparecem as vans que atendem uma escola a até 1,5 km da escola marcada e cujo desvio para buscar a criança é de até 4 km.
- Para cada van aparecem a empresa, a faixa e a média de preço (calculadas a partir das mensalidades dos alunos dessa van) e o **horário estimado de busca** (entrada da escola − 10 min − tempo de trajeto pela rota).
- Os resultados podem ser ordenados por menor preço, busca mais tarde ou mais perto da rota. Com mais de uma empresa, aparece uma tabela comparativa.
- **Tenho interesse** envia nome, telefone, e-mail (opcional) e o nome da criança. A empresa vê o pedido na aba **Interessados**, onde pode chamar no WhatsApp, marcar como contatado, descartar ou **matricular**. Matricular cria o aluno e o responsável e, se houver e-mail, cria o login como assinante com a senha 123456.
- A família não cria login sozinha: o login nasce na matrícula. Isso evita que alguém se registre com o e-mail de outro pai e veja a criança dele.
- A busca devolve só dados agregados, nunca o endereço de alunos. O pedido de interesse é validado no banco e o mesmo telefone na mesma van é aceito uma vez por dia.
- As escolas ganharam horário de entrada e saída (aba Escolas).
- Na demonstração, a Van 4 da Van Amiga também leva 2 alunos ao Colégio Horizonte, para comparar as duas empresas. Também há 2 interessados de exemplo.

## Avaliação mensal (estrelas 1 a 5)

- Todo mês, o responsável assinante vê na tela do filho: "De 0 a 10, quanto você recomendaria a van para um amigo?", com comentário opcional. Ele pode mudar a nota até o fim do mês (uma avaliação por van por mês).
- **Nota da van** = média de estrelas (1 a 5) dos últimos 3 meses, como nos apps de transporte. Faixas: Excelente (≥ 4,5), Muito bom (≥ 4,0), Regular (≥ 3,0) e Ruim (< 3,0). Com menos de 3 avaliações aparece "Poucas avaliações". No banco, o campo `nps` das funções guarda a média × 10 (47 = 4,7★). Notas antigas de 0–10 foram convertidas (9–10→5, 7–8→4, 5–6→3, 3–4→2, 0–2→1).
- **Empresa:** a nota de cada van aparece na aba Vans. O Painel mostra a média de estrelas, a % que avaliou no mês e os comentários, **sem o nome do responsável**.
- **Admin:** a nota de cada empresa aparece na tabela.
- **Procurar van:** cada van mostra o selo de estrelas, há a ordenação "Melhor avaliação" e a avaliação também entra no comparativo entre empresas.
- Só assinantes avaliam, e só a van do próprio filho (regra validada no banco).
- Na demonstração há avaliações dos últimos 3 meses (Sol +55, Van Amiga 0). O mae.pedro@teste.com está sem avaliação neste mês, para testar.

## Mensalidades por Pix (Asaas, com split)

**Como funciona**
- Cada empresa cadastra, uma vez, a **conta de recebimento** (subconta no Asaas) em **Mensalidades**.
- Todo mês a empresa toca em **Gerar cobranças do mês**. Cada aluno com mensalidade ganha uma cobrança Pix (QR Code e copia e cola) no nome do **responsável financeiro**, que precisa ter CPF cadastrado (o Asaas exige).
- **Split:** a cobrança nasce na conta da plataforma. O Asaas repassa (100 − taxa)% direto para a subconta da empresa, e a taxa fica com a plataforma. A taxa é configurada pelo admin no painel (padrão 10%) e vale para as próximas cobranças.
- O pai vê a mensalidade na tela do filho, toca em **Pagar com Pix** e copia o código. Quando o Pix cai, o Asaas avisa por webhook, a cobrança fica como paga e a tela do pai atualiza sozinha.
- **Inadimplentes:** as cobranças vencidas aparecem em Mensalidades → Inadimplentes. **Cobrar no WhatsApp** abre a conversa com o responsável e uma mensagem pronta com valor, vencimento e Pix copia e cola. Nada é disparado automaticamente.
- Um job diário marca como vencidas as cobranças que passaram da data.

**Configuração (uma vez, no Supabase → Edge Functions → Secrets)**
| Segredo | Valor |
|---|---|
| `ASAAS_API_KEY` | chave de API da conta principal da plataforma no Asaas (sandbox para testes) |
| `ASAAS_ENV` | `sandbox` para testes ou `production` para valer |
| `ASAAS_WEBHOOK_TOKEN` | uma senha qualquer que você inventa |

No Asaas (Integrações → Webhooks), aponte para `https://jgwpcsttkfvjzzbvvkim.supabase.co/functions/v1/payments` com o mesmo token em "Token de autenticação" e os eventos de cobrança (PAYMENT_*).

**Segurança**
- A chave do Asaas fica só no servidor (edge function `payments`).
- O webhook sem o token certo é recusado (403).
- O dono da empresa não consegue trocar a carteira do Asaas nem o próprio status (gatilho no banco).
- O pai só vê e paga as cobranças do próprio filho.

## Mensalidades com Pix direto e comprovante (sem gateway)
- **Empresa → Mensalidades:** cadastre a chave Pix (tipo, chave, nome de quem recebe) e toque em "Gerar cobranças do mês". Cada van pode ter chave própria (Vans → editar → Pix desta van).
- **Pai:** vê valor, chave e um Pix copia e cola já com o valor (BR Code gerado no aparelho). Paga pelo banco e anexa o comprovante (foto ou PDF, até 5 MB, bucket privado `comprovantes`).
- **Empresa ou motorista da van:** "Ver comprovante" → Confirmar ou Recusar (com motivo, que o pai vê). Também "Recebi em dinheiro" e "Desfazer baixa".
- **Controle por família (CRM):** últimos 6 meses por aluno, meses em atraso, valor devido, último pagamento, cobrança pronta no WhatsApp. Indicadores: adimplência do mês, recebido, em atraso, famílias devendo 1/2/3+ meses, comprovantes para conferir e tabela por van. O motorista vê o mesmo, limitado às vans dele, na aba Pagamentos do app.
- Se a empresa ativar o Asaas, as cobranças passam a ter baixa automática; sem Asaas tudo funciona com a chave Pix.
