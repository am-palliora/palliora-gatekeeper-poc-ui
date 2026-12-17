# Checkpoint 2 -- outbound CONTEXT policy.
# Runs on the WHOLE assembled payload, right before it goes to the
# external LLM. Catches things that are only sensitive once combined --
# checkpoint 1 only ever sees one tool call at a time and structurally
# cannot see this.
package gatekeeper.checkpoint2

import rego.v1

default decision := {
	"action": "allow",
	"rule": "default-allow",
	"reason": "No aggregation or leakage risk detected across the assembled context",
	"params": {},
}

# Employee names + compensation bands, individually fine, together let
# you identify an individual's pay. Anonymize names rather than block --
# the external LLM can usually still do the task (e.g. "what's the
# average senior engineer comp band") without real names attached.
decision := result if {
	"employee_names" in input.included_data_categories
	"compensation_data" in input.included_data_categories
	result := {
		"action": "anonymize",
		"rule": "name-compensation-aggregation-risk",
		"reason": "Employee names combined with compensation bands could identify individual pay; names anonymized before sending to the external LLM",
		"params": {"fields": ["name"]},
	}
}
