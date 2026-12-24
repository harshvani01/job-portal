export const DOMAINS = {
  cloud: 'Cloud and infrastructure',
  devtools: 'Developer tools',
  data: 'Data and databases',
  ai: 'AI and machine learning',
  security: 'Security',
  networking: 'Networking',
  saas: 'Business software',
  fintech: 'Finance and payments',
  consumer: 'Consumer and marketplaces',
  semis: 'Chips and hardware',
  auto: 'Automotive and industrial',
  gaming: 'Games and media',
  health: 'Health',
  services: 'Software services',
};

// name | domains | pattern (defaults to the name). Patterns ignore case unless given as a RegExp.
const LIST = `
Python||python
Java||java(?!\\s*script)
JavaScript||javascript|ecmascript|es6
TypeScript||typescript
C++|semis gaming|c\\+\\+
C#||c#|c sharp
Rust|cloud|rust(?=[\\s,./;)]|$)
Ruby||ruby
PHP||php
Scala|data|scala
Kotlin||kotlin
Objective-C||objective[- ]c
Perl||perl
Bash||bash|shell script(?:s|ing)?|shell/bash
PowerShell||powershell
SQL|data|sql|t-sql|pl/sql
Elixir||elixir
MATLAB|auto|matlab
Groovy||groovy
Solidity|fintech|solidity
Verilog|semis|(?:system)?verilog
VHDL|semis|vhdl
AWS|cloud|aws|amazon web services|ec2|cloudformation
Azure|cloud|azure(?! devops)|\\baks\\b
Google Cloud|cloud|gcp|google cloud(?: platform)?|gke
Oracle Cloud|cloud|oci|oracle cloud
Kubernetes|cloud devtools|kubernetes|k8s|\\baks\\b|\\beks\\b|\\bgke\\b|openshift
Docker|cloud devtools|docker|containerd|containeri[sz]ation|containers
Terraform|cloud devtools|terraform|opentofu
Bicep and ARM|cloud|bicep|arm templates?
Pulumi|cloud|pulumi
Ansible|cloud devtools|ansible
Chef or Puppet|cloud|puppet|chef(?= |,|/)(?=[^.]*(?:puppet|ansible|configuration|automation))
Infrastructure as code|cloud devtools|infrastructure[- ]as[- ]code|iac
Kubernetes operators|cloud|kubernetes operators?|kubebuilder|controller-runtime|custom resource definitions?|crds?|operator pattern
Service mesh|cloud networking|service mesh|istio|linkerd|envoy
Linux|cloud|linux|unix
Windows Server|cloud|windows server
VMware|cloud|vmware|vsphere|esxi|vcenter
Virtualization|cloud semis|virtuali[sz]ation|hypervisors?|kvm|hyper-v
OpenStack|cloud|openstack
Serverless|cloud|serverless|aws lambda|azure functions|cloud functions
CI/CD|devtools|ci/?cd|ci / cd|continuous (?:integration|delivery|deployment)
Jenkins|devtools|jenkins
GitHub Actions|devtools|github actions
GitLab CI|devtools|gitlab[- ]ci
Azure DevOps|devtools|azure devops|azure pipelines
Argo CD|devtools cloud|argo ?cd|argocd
GitOps|devtools cloud|gitops|fluxcd
Git||git(?!hub|lab|ops)
Site reliability|cloud devtools|site reliability|sre|slos?|slis?|error budgets?
Incident response|cloud|incident (?:response|management)|on-?call|root cause analysis|post-?mortems?
Observability|cloud devtools|observability|monitoring and alerting|telemetry|distributed tracing
Prometheus|cloud devtools|prometheus
Grafana|cloud devtools|grafana
OpenTelemetry|devtools|opentelemetry|otel
Datadog|devtools|datadog
Splunk|security devtools|splunk
Distributed systems|cloud data|distributed (?:systems?|computing|services|applications?)
Microservices|cloud|micro-?services?
REST APIs||rest(?:ful)?(?: |-)?apis?|rest(?:ful)? (?:web )?services|restful
API design||api design|design(?:ing)? apis?|apis? development
gRPC|cloud|grpc|protobuf|protocol buffers
GraphQL||graphql
Kafka|data cloud|kafka
RabbitMQ||rabbitmq|activemq
Message queues|cloud|message (?:queues?|brokers?)|pub/?sub|service bus|sqs
Event-driven architecture|cloud|event[- ]driven
System design||system design|software architecture|architectural design|design patterns
Multithreading||multi-?thread(?:ed|ing)|concurren(?:t|cy)|parallel programming
Data structures and algorithms||data structures|algorithms
Object-oriented design||object[- ]oriented|oop|oops|ood
Spring Boot||spring ?boot|spring framework|spring mvc|java spring
.NET||\\.net(?: core| framework)?|dotnet|asp\\.net
Node.js||node\\.?js
Express||express\\.?js
Django||django
Flask||flask
FastAPI||fastapi
PostgreSQL|data|postgres(?:ql)?
MySQL|data|mysql|mariadb
SQL Server|data|sql server|mssql|azure sql
MongoDB|data|mongo(?:db)?
Cassandra|data|cassandra|scylladb
DynamoDB|data cloud|dynamo ?db
Cosmos DB|data cloud|cosmos ?db
NoSQL|data|nosql
Redis|data|redis|valkey|memcached
Elasticsearch|data|elastic ?search|opensearch|elk stack
Neo4j|data|neo4j|graph databases?
ClickHouse|data|clickhouse
Snowflake|data|snowflake
BigQuery|data|bigquery
Redshift|data|redshift
Databricks|data ai|databricks
Kusto|data|kusto|kql|azure data explorer
Database internals|data|database internals|storage engines?|query (?:engines?|optimi[sz]ers?|planners?)
Hadoop|data|hadoop|hdfs|mapreduce
Hive|data|hive|presto|trino
Flink|data|flink|stream processing
Airflow|data|airflow|dagster
dbt|data|dbt
ETL|data|etl|elt
Data pipelines|data|data pipelines?
Data modeling|data|data model(?:l?ing|s)?
Data warehousing|data|data (?:warehous(?:e|es|ing)|lakes?|lakehouse)
Tableau|data|tableau
Power BI|data|power ?bi
Looker|data|looker
Pandas|data ai|pandas|numpy
Iceberg or Delta Lake|data|iceberg|delta lake|parquet
Statistics|data ai|statistics|statistical
A/B testing|consumer data|a/b test(?:s|ing)?|experimentation
Machine learning|ai|machine[- ]learning|ml models?|\\bml\\b
Deep learning|ai|deep learning|neural networks?
PyTorch|ai|pytorch
TensorFlow|ai|tensorflow|keras|jax
scikit-learn|ai|scikit-?learn|sklearn|xgboost
NLP|ai|nlp|natural language processing
Computer vision|ai auto|computer vision|opencv
LLMs|ai|llms?|large language models?|gpt|claude|foundation models?
Generative AI|ai|gen(?:erative)? ?ai|genai
RAG|ai|rag|retrieval[- ]augmented
AI agents|ai|(?:ai|autonomous|llm) agents?|agentic|multi-agent|model context protocol|mcp
Prompt engineering|ai|prompt engineering|prompting
LangChain|ai|langchain|langgraph|llamaindex|semantic kernel
MLOps|ai devtools|mlops|mlflow|kubeflow
Model serving|ai|model (?:serving|inference|deployment)|inference (?:serving|optimi[sz]ation|engines?)|vllm|triton
Vector databases|ai data|vector (?:databases?|search|stores?)|pinecone|faiss|embeddings
Recommendation systems|ai consumer|recommend(?:ation|er) systems?|ranking systems?
Reinforcement learning|ai|reinforcement learning|rlhf
CUDA|ai semis|cuda
GPU computing|ai semis|gpus?|gpgpu
AI coding tools|ai devtools|github copilot|cursor(?= |,|/)(?=[^.]*(?:claude|copilot|ai))|claude code|ai[- ]assisted (?:development|coding)
Angular||angular(?:js)?
Vue||vue(?:\\.?js)?
Next.js||next\\.?js
HTML and CSS||html5?|css3?|sass
Redux||redux
Tailwind CSS||tailwind
React Native|consumer|react native
Android|consumer|android
iOS|consumer|ios
Flutter|consumer|flutter
Networking|networking cloud|computer networks?|networking|network (?:protocols?|engineering|infrastructure|programming)
TCP/IP|networking|tcp(?:/ip)?|udp
DNS|networking|dns
BGP|networking|bgp|ospf|mpls|routing protocols?
Load balancing|networking cloud|load[- ]balanc(?:ing|ers?)
SDN|networking|sdn|software[- ]defined network(?:ing|s)?|nsx|open vswitch
eBPF|networking cloud|ebpf|xdp
VPN and firewalls|networking security|vpns?|ipsec|firewalls?
Operating systems|semis cloud|operating systems?|os internals
Linux kernel|semis cloud|linux kernel|kernel (?:development|programming|modules?|space)
Embedded systems|semis auto|embedded (?:systems?|software|linux|c\\b|devices?|platforms?|engineer(?:ing)?|development|firmware|products?)
Firmware|semis|firmware|bios|uefi|bmc
Device drivers|semis|(?:device|kernel) drivers?
RTOS|semis auto|rtos|freertos|autosar
Storage systems|cloud data|storage (?:systems?|platforms?|technologies|infrastructure)|block storage|file systems?|filesystems?|object storage
Compilers|semis devtools|compilers?|llvm|mlir
Performance tuning||performance (?:tuning|optimi[sz]ation|engineering|analysis)|profiling
Application security|security|application security|appsec|owasp|secure coding
Cloud security|security cloud|cloud security|cspm|cnapp
Identity and access|security|iam|identity (?:and|&) access|active directory|entra(?: id)?|rbac
OAuth and SSO|security|oauth2?|oidc|openid|saml|sso
Cryptography|security fintech|cryptograph(?:y|ic)|encryption|pki|tls
SIEM|security|siem|sentinel
Penetration testing|security|penetration test(?:ing|s)?|pen-?test(?:ing)?|red team
Threat modeling|security|threat (?:model(?:l?ing|s)?|detection|hunting|intelligence)
Vulnerability management|security|vulnerability (?:management|assessments?|scanning|research)|cves?
Compliance|security fintech|soc ?2|iso ?27001|fedramp|pci(?:[- ]dss)?|hipaa|gdpr
RTL design|semis|rtl|micro-?architecture
ASIC or FPGA|semis|asics?|fpgas?
Physical design|semis|physical design|place and route|timing closure|\\bsta\\b
Design verification|semis|uvm|design verification|functional verification
PCIe|semis|pci-?e|pci express|nvme|cxl
Unit testing||unit test(?:s|ing)?|junit|pytest|tdd|test[- ]driven
Test automation||test automation|automated test(?:s|ing)?|automation framework|selenium|cypress|playwright
Performance testing||(?:performance|load) test(?:s|ing)?|jmeter
Agile||agile|scrum|kanban
Product management|saas|product management|product roadmap|product strategy
Payments|fintech|payments?|upi|payment gateways?
Trading systems|fintech|trading (?:systems?|platforms?)|market data|high[- ]frequency trading
Blockchain|fintech|blockchain|smart contracts?|web3
Fraud and risk|fintech|fraud|risk (?:models?|engines?|platforms?)
SAP|saas|sap(?: hana)?|abap
Salesforce platform|saas|salesforce(?: developer| platform| crm)|apex|lightning web components?
ServiceNow platform|saas|servicenow
Robotics|auto|robotics|\\bros2?\\b|slam
Autonomous driving|auto|autonomous (?:driving|vehicles?)|adas|lidar
Healthcare data|health|fhir|hl7|electronic health records?|\\behr\\b|dicom
Game development|gaming|unreal(?: engine)?|unity(?:3d| engine)|game (?:engines?|development)
`;

// These collide with ordinary words, so they only count in a list of technologies.
// Lower case still counts between separators, as in "react, node".
const listed = (word) => `(?<=[,/|;(]\\s*)${word}(?![\\w-])(?=\\s*(?:[,/|;).]|and\\b|or\\b|$))|(?<![\\w-])${word}(?=\\s*[,/|;)])`;
const cased = (pattern, word) => new RegExp(`(?<![\\w-])(?:${pattern})(?![\\w+#])|${listed(word)}`, 'g');

const CASED = [
  ['React', [], cased('React(?:\\.?js|JS)?(?! [Nn]ative)|[Rr]eact\\.?[Jj][Ss]', 'react')],
  ['Swift', [], cased('Swift(?! (?:response|action|resolution|delivery))', 'swift')],
  ['Spark', ['data'], cased('(?:Apache )?Spark|[Pp]y[Ss]park', 'spark')],
  ['Helm', ['cloud'], cased('Helm|helm charts?', 'helm')],
  ['Ruby on Rails', [], cased('(?:Ruby on )?Rails|ruby on rails|RoR', 'rails')],
  ['Go', ['cloud', 'devtools'], /(?<![\w-])(?:Golang|golang|GoLang)\b|(?<![\w.-])Go(?=\s*(?:,|\/|\)|;|\||\.(?:\s|$)|$|\n|and\s+[A-Z]|or\s+[A-Z]|or similar|programming|lang\b|\())/g],
  ['C', ['semis'], /(?<![\w+#.&'’-])C(?=\s*(?:,|\/\s*C\+\+|\/|\)|;|\||and\s+C\+\+|or\s+C\+\+|programming))(?!\s*,?\s*(?:[Ll]evel|[Ss]uite)\b)/g],
  ['SoC', ['semis'], /\bSoCs?\b/g],
  ['R', ['data'], /(?<![\w&'’-])R(?=\s*(?:,|\/|\)|;|\||or\s+Python|and\s+Python))(?!\s*&)/g],
];

export const SKILLS = [
  ...LIST.trim().split('\n').map((line) => {
    const cut1 = line.indexOf('|');
    const cut2 = line.indexOf('|', cut1 + 1);
    const name = line.slice(0, cut1);
    return {
      name,
      domains: line.slice(cut1 + 1, cut2).split(' ').filter(Boolean),
      re: new RegExp(`(?<![\\w+#.-])(?:${line.slice(cut2 + 1)})(?![\\w+#])`, 'gi'),
    };
  }),
  ...CASED.map(([name, domains, re]) => ({ name, domains, re })),
];

// Knowing the first means knowing the second.
const IMPLIES = `
Terraform, Bicep and ARM, Pulumi, Ansible > Infrastructure as code
MongoDB, Cassandra, DynamoDB, Cosmos DB, Redis > NoSQL
PostgreSQL, MySQL, SQL Server > SQL
Kafka, RabbitMQ > Message queues
Jenkins, GitHub Actions, GitLab CI, Azure DevOps, Argo CD > CI/CD
Argo CD > GitOps
Kubernetes > Docker
Prometheus, Grafana, Datadog, OpenTelemetry > Observability
RAG, LangChain > LLMs
RAG, LangChain, LLMs > Generative AI
PyTorch, TensorFlow > Deep learning
PyTorch, TensorFlow, Deep learning, NLP, Computer vision, scikit-learn > Machine learning
Spring Boot > Java
Django, Flask, FastAPI > Python
.NET > C#
Next.js, Redux, React Native > React
React, Angular, Vue, Node.js, TypeScript > JavaScript
Linux kernel, Device drivers > Operating systems
`.trim().split('\n').map((l) => l.split(' > ')).map(([from, to]) => [from.split(', ').map((s) => s.toLowerCase()), to.toLowerCase()]);

/** Lower-case set of skills, including the ones they imply. */
export function skillSet(names) {
  const have = new Set(names.map((n) => n.toLowerCase()));
  for (const [from, to] of IMPLIES) if (from.some((s) => have.has(s))) have.add(to);
  return have;
}

const BY_NAME = new Map(SKILLS.map((s) => [s.name.toLowerCase(), s]));
export const domainsOf = (name) => BY_NAME.get(String(name).toLowerCase())?.domains ?? [];

/** Known skill names in a piece of text. */
export function findSkills(text) {
  const found = [];
  for (const s of SKILLS) {
    s.re.lastIndex = 0;
    if (s.re.test(text)) found.push(s.name);
  }
  return found;
}

/** Turns what a person typed ("k8s, golang") into known skill names, keeping unknown ones as typed. */
export function normalizeSkill(typed) {
  const t = String(typed || '').trim().slice(0, 60);
  if (!t) return null;
  const exact = BY_NAME.get(t.toLowerCase());
  if (exact) return exact.name;
  for (const typed of [t, t[0].toUpperCase() + t.slice(1)]) for (const s of SKILLS) {
    s.re.lastIndex = 0;
    if (s.re.exec(typed)?.[0].length === t.length) return s.name;
  }
  return t;
}
